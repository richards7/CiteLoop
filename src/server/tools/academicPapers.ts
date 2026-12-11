import * as cheerio from 'cheerio';
import type { AcademicPaperRecord } from '../../shared/types.ts';
import { recomputePaperCitation } from '../../shared/citationFormatter.ts';
import { TTLCache } from '../cache.ts';

export interface AcademicSearchOutput {
  keywords: string;
  publication: string;
  provider: string;
  papers: AcademicPaperRecord[];
  cached: boolean;
}

export const academicCache = new TTLCache<Omit<AcademicSearchOutput, 'cached'>>(
  200,
  20 * 60 * 1000
);

const API_TIMEOUT_MS = 10_000;
const USER_AGENT = 'CiteLoopResearchAgent/1.0 (mailto:research@citeloop.local)';

interface PublisherSpec {
  canonicalName: string;
  crossrefPrefix?: string;
  officialHostPattern?: string;
  isArxiv?: boolean;
}

const PUBLISHER_REGISTRY: Record<string, PublisherSpec> = {
  ieee: {
    canonicalName: 'IEEE',
    crossrefPrefix: '10.1109',
    officialHostPattern: 'ieeexplore.ieee.org',
  },
  acm: {
    canonicalName: 'ACM',
    crossrefPrefix: '10.1145',
    officialHostPattern: 'dl.acm.org',
  },
  springer: {
    canonicalName: 'Springer',
    crossrefPrefix: '10.1007',
    officialHostPattern: 'link.springer.com',
  },
  elsevier: {
    canonicalName: 'Elsevier / ScienceDirect',
    crossrefPrefix: '10.1016',
    officialHostPattern: 'sciencedirect.com',
  },
  sciencedirect: {
    canonicalName: 'Elsevier / ScienceDirect',
    crossrefPrefix: '10.1016',
    officialHostPattern: 'sciencedirect.com',
  },
  nature: {
    canonicalName: 'Nature',
    crossrefPrefix: '10.1038',
    officialHostPattern: 'nature.com',
  },
  wiley: {
    canonicalName: 'Wiley',
    crossrefPrefix: '10.1002',
    officialHostPattern: 'onlinelibrary.wiley.com',
  },
  mdpi: {
    canonicalName: 'MDPI',
    crossrefPrefix: '10.3390',
    officialHostPattern: 'mdpi.com',
  },
  arxiv: {
    canonicalName: 'arXiv',
    isArxiv: true,
    officialHostPattern: 'arxiv.org',
  },
};

export function resolvePublisherSpec(publication?: string): PublisherSpec | null {
  const raw = (publication ?? '').trim().toLowerCase();
  if (!raw || raw === 'any' || raw === 'all' || raw === 'none') return null;

  for (const [key, spec] of Object.entries(PUBLISHER_REGISTRY)) {
    if (raw === key || raw.includes(key)) {
      return spec;
    }
  }
  return { canonicalName: publication!.trim() };
}

/**
 * Automatically detects an explicit academic publisher mentioned in a prompt
 * (e.g. "research on keyword 'LLM' in ieee research papers") when the user
 * leaves the Publication dropdown on "Any publication".
 */
export function detectPublicationFromPrompt(prompt: string): string | undefined {
  const text = (prompt ?? '').trim();
  if (!text) return undefined;
  const patterns: Array<{ regex: RegExp; canonical: string }> = [
    { regex: /\bieee(?:\s+xplore)?\b/i, canonical: 'IEEE' },
    { regex: /\bacm(?:\s+digital\s+library)?\b/i, canonical: 'ACM' },
    { regex: /\bspringer(?:\s+link|\s+nature)?\b/i, canonical: 'Springer' },
    { regex: /\b(?:elsevier|sciencedirect)\b/i, canonical: 'Elsevier' },
    { regex: /\barxiv\b/i, canonical: 'arXiv' },
    { regex: /\bmdpi\b/i, canonical: 'MDPI' },
  ];
  for (const item of patterns) {
    if (item.regex.test(text)) {
      return item.canonical;
    }
  }
  return undefined;
}

function reconstructOpenAlexAbstract(
  invertedIndex: Record<string, number[]> | null | undefined
): string {
  if (!invertedIndex || typeof invertedIndex !== 'object') return '';
  const words: string[] = [];
  for (const [word, positions] of Object.entries(invertedIndex)) {
    if (!Array.isArray(positions)) continue;
    for (const pos of positions) {
      if (pos >= 0 && pos < 120) {
        words[pos] = word;
      }
    }
  }
  return words.filter(Boolean).join(' ').trim().slice(0, 320);
}

function deriveIEEEPdfUrl(officialUrl: string, oaPdfUrl?: string): {
  pdfUrl: string;
  pdfAccess: 'direct_pdf' | 'publisher_download';
} {
  if (oaPdfUrl && /^https?:\/\//i.test(oaPdfUrl)) {
    return { pdfUrl: oaPdfUrl, pdfAccess: 'direct_pdf' };
  }
  const arnumberMatch = /ieeexplore\.ieee\.org\/(?:document|abstract\/document)\/(\d+)/i.exec(
    officialUrl
  );
  if (arnumberMatch) {
    return {
      pdfUrl: `https://ieeexplore.ieee.org/stamp/stamp.jsp?tp=&arnumber=${arnumberMatch[1]}`,
      pdfAccess: 'publisher_download',
    };
  }
  return {
    pdfUrl: officialUrl,
    pdfAccess: 'publisher_download',
  };
}

async function searchOpenAlex(
  keywords: string,
  spec: PublisherSpec | null,
  maxResults: number
): Promise<AcademicPaperRecord[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);

  try {
    const params = new URLSearchParams({
      search: keywords,
      'per-page': String(Math.min(10, maxResults + 3)),
      sort: 'relevance_score:desc',
    });

    if (spec?.crossrefPrefix === '10.1109') {
      // OpenAlex publisher ID for IEEE is P4310319808
      params.set('filter', 'primary_location.source.host_organization:https://openalex.org/P4310319808');
    } else if (spec?.crossrefPrefix === '10.1145') {
      params.set('filter', 'primary_location.source.host_organization:https://openalex.org/P4310319798');
    } else if (spec?.crossrefPrefix === '10.1007') {
      params.set('filter', 'primary_location.source.host_organization:https://openalex.org/P4310319900');
    } else if (spec?.crossrefPrefix === '10.1016') {
      params.set('filter', 'primary_location.source.host_organization:https://openalex.org/P4310320990');
    } else if (spec?.crossrefPrefix === '10.3390') {
      params.set('filter', 'primary_location.source.host_organization:https://openalex.org/P4310310987');
    }

    const res = await fetch(`https://api.openalex.org/works?${params.toString()}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`OpenAlex returned HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      results?: Array<{
        id?: string;
        doi?: string;
        title?: string;
        display_name?: string;
        publication_year?: number;
        authorships?: Array<{ author?: { display_name?: string } }>;
        primary_location?: {
          landing_page_url?: string;
          pdf_url?: string;
          source?: { display_name?: string; host_organization_name?: string };
        };
        best_oa_location?: { pdf_url?: string; landing_page_url?: string };
        locations?: Array<{ pdf_url?: string; landing_page_url?: string; is_oa?: boolean }>;
        open_access?: { oa_url?: string };
        biblio?: { volume?: string; issue?: string; first_page?: string; last_page?: string };
        abstract_inverted_index?: Record<string, number[]>;
      }>;
    };

    const records: AcademicPaperRecord[] = [];
    for (const work of data.results ?? []) {
      if (records.length >= maxResults) break;
      const title = (work.display_name || work.title || '').replace(/\s+/g, ' ').trim();
      if (!title) continue;

      const rawDoi = (work.doi || '').replace(/^https?:\/\/doi\.org\//i, '').trim();
      const landing = work.primary_location?.landing_page_url || '';
      const officialUrl =
        landing && /^https?:\/\//i.test(landing)
          ? landing
          : rawDoi
            ? `https://doi.org/${rawDoi}`
            : '';
      if (!officialUrl) continue;

      const locationOaPdf =
        (work.locations ?? []).find(
          (loc) => loc.pdf_url && /^https?:\/\//i.test(loc.pdf_url)
        )?.pdf_url || '';

      const oaPdf =
        work.best_oa_location?.pdf_url ||
        work.primary_location?.pdf_url ||
        locationOaPdf ||
        (work.open_access?.oa_url?.toLowerCase().endsWith('.pdf') ? work.open_access.oa_url : '') ||
        '';

      const pdfMeta = deriveIEEEPdfUrl(officialUrl, oaPdf);
      const authors = (work.authorships ?? [])
        .map((a) => a.author?.display_name?.trim() || '')
        .filter(Boolean)
        .slice(0, 8);

      const firstPage = work.biblio?.first_page?.trim() || '';
      const lastPage = work.biblio?.last_page?.trim() || '';
      const pages =
        firstPage && lastPage && firstPage !== lastPage
          ? `${firstPage}-${lastPage}`
          : firstPage;

      const base: AcademicPaperRecord = {
        id: `oa-${records.length + 1}-${rawDoi || Date.now()}`,
        refNo: records.length + 1,
        title,
        authors,
        year: work.publication_year ? String(work.publication_year) : '',
        venue: work.primary_location?.source?.display_name?.trim() || '',
        publisher:
          work.primary_location?.source?.host_organization_name?.trim() ||
          spec?.canonicalName ||
          'Academic Publication',
        doi: rawDoi,
        volume: work.biblio?.volume?.trim() || '',
        issue: work.biblio?.issue?.trim() || '',
        pages,
        abstract: reconstructOpenAlexAbstract(work.abstract_inverted_index),
        officialUrl,
        pdfUrl: pdfMeta.pdfUrl,
        pdfAccess: pdfMeta.pdfAccess,
        sourceApi: 'openalex',
        missingFields: [],
        citationStatus: 'complete',
        formattedCitations: { ieee: '', apa: '', bibtex: '' },
      };

      records.push(recomputePaperCitation(base));
    }

    return records;
  } finally {
    clearTimeout(timer);
  }
}

async function searchCrossref(
  keywords: string,
  spec: PublisherSpec | null,
  maxResults: number
): Promise<AcademicPaperRecord[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);

  try {
    const params = new URLSearchParams({
      query: spec && !spec.crossrefPrefix ? `${keywords} ${spec.canonicalName}` : keywords,
      rows: String(maxResults),
    });
    if (spec?.crossrefPrefix) {
      params.set('filter', `prefix:${spec.crossrefPrefix}`);
    }

    const res = await fetch(`https://api.crossref.org/works?${params.toString()}`, {
      headers: { 'User-Agent': USER_AGENT, Accept: 'application/json' },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`Crossref returned HTTP ${res.status}`);
    }

    const data = (await res.json()) as {
      message?: {
        items?: Array<{
          DOI?: string;
          URL?: string;
          title?: string[];
          author?: Array<{ given?: string; family?: string; name?: string }>;
          'container-title'?: string[];
          publisher?: string;
          volume?: string;
          issue?: string;
          page?: string;
          issued?: { 'date-parts'?: number[][] };
          link?: Array<{ URL?: string; 'content-type'?: string }>;
          resource?: { primary?: { URL?: string } };
          abstract?: string;
        }>;
      };
    };

    const records: AcademicPaperRecord[] = [];
    for (const item of data.message?.items ?? []) {
      if (records.length >= maxResults) break;
      const title = (item.title?.[0] || '').replace(/\s+/g, ' ').trim();
      if (!title) continue;

      const doi = (item.DOI || '').trim();
      const officialUrl =
        item.resource?.primary?.URL ||
        item.URL ||
        (doi ? `https://doi.org/${doi}` : '');
      if (!officialUrl || !/^https?:\/\//i.test(officialUrl)) continue;

      const directPdfLink = (item.link ?? []).find(
        (l) =>
          l.URL &&
          (l['content-type']?.toLowerCase().includes('pdf') ||
            l.URL.toLowerCase().endsWith('.pdf'))
      )?.URL;

      const pdfMeta = deriveIEEEPdfUrl(officialUrl, directPdfLink);
      const authors = (item.author ?? [])
        .map((a) => {
          if (a.given && a.family) return `${a.given.trim()} ${a.family.trim()}`;
          return (a.family || a.name || '').trim();
        })
        .filter(Boolean)
        .slice(0, 8);

      const yearNum = item.issued?.['date-parts']?.[0]?.[0];
      const cleanAbstract = item.abstract
        ? cheerio.load(item.abstract).text().replace(/\s+/g, ' ').trim().slice(0, 320)
        : '';

      const base: AcademicPaperRecord = {
        id: `cr-${records.length + 1}-${doi || Date.now()}`,
        refNo: records.length + 1,
        title,
        authors,
        year: yearNum ? String(yearNum) : '',
        venue: (item['container-title']?.[0] || '').trim(),
        publisher: (item.publisher || spec?.canonicalName || 'Scholarly Publisher').trim(),
        doi,
        volume: (item.volume || '').trim(),
        issue: (item.issue || '').trim(),
        pages: (item.page || '').trim(),
        abstract: cleanAbstract,
        officialUrl,
        pdfUrl: pdfMeta.pdfUrl,
        pdfAccess: pdfMeta.pdfAccess,
        sourceApi: 'crossref',
        missingFields: [],
        citationStatus: 'complete',
        formattedCitations: { ieee: '', apa: '', bibtex: '' },
      };

      records.push(recomputePaperCitation(base));
    }

    return records;
  } finally {
    clearTimeout(timer);
  }
}

async function searchArxiv(
  keywords: string,
  maxResults: number
): Promise<AcademicPaperRecord[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), API_TIMEOUT_MS);

  try {
    const query = `all:${keywords.replace(/\s+/g, '+AND+all:')}`;
    const url = `https://export.arxiv.org/api/query?search_query=${query}&start=0&max_results=${maxResults}`;
    const res = await fetch(url, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal,
    });
    if (!res.ok) {
      throw new Error(`arXiv API returned HTTP ${res.status}`);
    }

    const xml = await res.text();
    const $ = cheerio.load(xml, { xmlMode: true });
    const records: AcademicPaperRecord[] = [];

    $('entry').each((_, el) => {
      if (records.length >= maxResults) return false;
      const title = $(el).find('title').first().text().replace(/\s+/g, ' ').trim();
      const idUrl = $(el).find('id').first().text().trim().replace(/^http:/, 'https:');
      const published = $(el).find('published').first().text().trim();
      const year = published.slice(0, 4);
      const summary = $(el).find('summary').first().text().replace(/\s+/g, ' ').trim().slice(0, 320);
      const authors: string[] = [];
      $(el)
        .find('author > name')
        .each((__, a) => {
          const name = $(a).text().trim();
          if (name) authors.push(name);
        });

      const arxivIdMatch = /arxiv\.org\/abs\/([^?\s]+)/i.exec(idUrl);
      const arxivId = arxivIdMatch?.[1] || '';
      const pdfUrl = arxivId ? `https://arxiv.org/pdf/${arxivId}.pdf` : idUrl;

      if (!title || !idUrl) return undefined;

      const base: AcademicPaperRecord = {
        id: `ax-${records.length + 1}-${arxivId || Date.now()}`,
        refNo: records.length + 1,
        title,
        authors: authors.slice(0, 8),
        year,
        venue: arxivId ? `arXiv preprint arXiv:${arxivId}` : 'arXiv preprint',
        publisher: 'arXiv',
        doi: arxivId ? `10.48550/arXiv.${arxivId.replace(/v\d+$/, '')}` : '',
        volume: '',
        issue: '',
        pages: '',
        abstract: summary,
        officialUrl: idUrl,
        pdfUrl,
        pdfAccess: 'direct_pdf',
        sourceApi: 'arxiv',
        missingFields: [],
        citationStatus: 'complete',
        formattedCitations: { ieee: '', apa: '', bibtex: '' },
      };

      records.push(recomputePaperCitation(base));
      return undefined;
    });

    return records;
  } finally {
    clearTimeout(timer);
  }
}

export async function executeAcademicPaperSearch(
  keywords: string,
  publication?: string,
  maxResults = 5
): Promise<AcademicSearchOutput> {
  const cleanKeywords = (keywords ?? '').trim();
  if (!cleanKeywords) {
    throw new Error('search_academic_papers requires non-empty research keywords');
  }
  const boundedMax = Math.max(1, Math.min(8, Math.floor(maxResults || 5)));
  const spec = resolvePublisherSpec(publication);
  const pubLabel = spec?.canonicalName ?? 'All Publications';
  const cacheKey = `papers:${pubLabel.toLowerCase()}::${cleanKeywords.toLowerCase()}::${boundedMax}`;

  const cached = academicCache.get(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  let papers: AcademicPaperRecord[] = [];
  let provider = 'openalex';
  const errors: string[] = [];

  if (spec?.isArxiv) {
    try {
      papers = await searchArxiv(cleanKeywords, boundedMax);
      provider = 'arxiv';
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  } else {
    // Prefer Crossref for strict official IEEE/ACM/Springer/Elsevier DOI prefixes,
    // and enrich / fallback with OpenAlex for direct OA PDF download links!
    if (spec?.crossrefPrefix) {
      try {
        const [crPapers, oaPapers] = await Promise.all([
          searchCrossref(cleanKeywords, spec, boundedMax).catch((e) => {
            errors.push(e instanceof Error ? e.message : String(e));
            return [] as AcademicPaperRecord[];
          }),
          searchOpenAlex(cleanKeywords, spec, boundedMax).catch((e) => {
            errors.push(e instanceof Error ? e.message : String(e));
            return [] as AcademicPaperRecord[];
          }),
        ]);

        // Prefer OpenAlex records when they have direct ieeexplore.ieee.org landing pages & OA PDFs,
        // merging unique Crossref IEEE records to fill out the list
        const merged: AcademicPaperRecord[] = [];
        const seen = new Set<string>();
        for (const p of [...oaPapers, ...crPapers]) {
          const dedupeKey = (p.doi || p.title).toLowerCase();
          if (seen.has(dedupeKey)) continue;
          seen.add(dedupeKey);
          merged.push({ ...p, refNo: merged.length + 1 });
          if (merged.length >= boundedMax) break;
        }
        papers = merged.map(recomputePaperCitation);
        provider = oaPapers.length > 0 && crPapers.length > 0
          ? `${spec.canonicalName} (OpenAlex + Crossref)`
          : oaPapers.length > 0
            ? `${spec.canonicalName} (OpenAlex)`
            : `${spec.canonicalName} (Crossref)`;
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }
    } else {
      // No specific publisher requested -> search OpenAlex across all publications + arXiv fallback
      try {
        papers = await searchOpenAlex(cleanKeywords, spec, boundedMax);
        provider = 'openalex';
      } catch (err) {
        errors.push(err instanceof Error ? err.message : String(err));
      }

      if (papers.length === 0) {
        try {
          papers = await searchCrossref(cleanKeywords, spec, boundedMax);
          provider = 'crossref';
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }

      if (papers.length === 0) {
        try {
          papers = await searchArxiv(cleanKeywords, boundedMax);
          provider = 'arxiv';
        } catch (err) {
          errors.push(err instanceof Error ? err.message : String(err));
        }
      }
    }
  }

  if (papers.length === 0 && errors.length > 0) {
    throw new Error(`Academic paper search failed: ${errors.join('; ')}`);
  }

  const output: Omit<AcademicSearchOutput, 'cached'> = {
    keywords: cleanKeywords,
    publication: pubLabel,
    provider,
    papers,
  };

  if (papers.length > 0) {
    academicCache.set(cacheKey, output);
  }

  return { ...output, cached: false };
}
