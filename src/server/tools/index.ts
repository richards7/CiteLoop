import { Type, type FunctionDeclaration } from '@google/genai';
import type {
  AcademicPaperRecord,
  CacheStatsResponse,
  FetchedPageRecord,
  ToolName,
} from '../../shared/types.ts';
import { academicCache, executeAcademicPaperSearch } from './academicPapers.ts';
import { evaluateExpression } from './calculator.ts';
import { executeFetchPage, pageCache } from './fetchPage.ts';
import { executeWebSearch, searchCache } from './webSearch.ts';
import { semanticAnswerCache } from '../semanticCache.ts';

export const RESEARCH_TOOL_DECLARATIONS: FunctionDeclaration[] = [
  {
    name: 'search_academic_papers',
    description:
      'Search scholarly research papers by research keywords and optional publication/publisher name (such as IEEE, ACM, Springer, Elsevier, arXiv, Nature, Wiley, MDPI). When a publication like IEEE is specified, returns official IEEE Xplore/DOI paper links with downloadable PDF links and citation metadata (authors, year, venue, volume, pages, DOI, and any missing fields). When no publication is specified, searches across all scholarly publications.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        keywords: {
          type: Type.STRING,
          description:
            'Research keywords or paper topic, e.g. "federated learning differential privacy" or "transformer quantization".',
        },
        publication: {
          type: Type.STRING,
          description:
            'Optional publication or publisher name, e.g. "IEEE", "ACM", "Springer", "Elsevier", "arXiv", "Nature", "MDPI". Leave empty to search all publications.',
        },
        max_results: {
          type: Type.INTEGER,
          description: 'Number of papers to return (1 to 8, default 5).',
        },
      },
      required: ['keywords'],
    },
  },
  {
    name: 'web_search',
    description:
      'Search the web for general web pages and snippets on a topic. Returns a list of URLs, titles, and brief snippets. Always follow up by calling fetch_page on the most promising URLs before citing them.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        query: {
          type: Type.STRING,
          description: 'Focused search query string.',
        },
        max_results: {
          type: Type.INTEGER,
          description: 'Number of results to return (1 to 8, default 5).',
        },
      },
      required: ['query'],
    },
  },
  {
    name: 'fetch_page',
    description:
      'Fetch a web page over HTTP/HTTPS and return cleaned, truncated readable text. You MUST fetch a URL with this tool before you are allowed to cite it in your final answer (unless returned by search_academic_papers).',
    parameters: {
      type: Type.OBJECT,
      properties: {
        url: {
          type: Type.STRING,
          description: 'The full http:// or https:// URL to fetch and read.',
        },
        max_chars: {
          type: Type.INTEGER,
          description:
            'Optional maximum character limit for the returned text (default 6500, max 12000).',
        },
      },
      required: ['url'],
    },
  },
  {
    name: 'calculator',
    description:
      'Evaluate mathematical expressions accurately (arithmetic, exponents, percentages, sqrt, log, ln, round, min, max, PI, E). Use this for any numerical comparison, growth rate, percentage change, or unit calculation.',
    parameters: {
      type: Type.OBJECT,
      properties: {
        expression: {
          type: Type.STRING,
          description:
            'Mathematical expression to evaluate, e.g. "(450 - 320) / 320 * 100" or "sqrt(144) + 2^8".',
        },
      },
      required: ['expression'],
    },
  },
];

export interface ToolDispatchResult {
  name: ToolName;
  status: 'success' | 'error';
  summary: string;
  error?: string;
  cached: boolean;
  durationMs: number;
  llmResponse: Record<string, unknown>;
  rawPreview: string;
  fetchedPage?: FetchedPageRecord;
  papers?: AcademicPaperRecord[];
}

export async function dispatchToolCall(
  rawName: string,
  rawArgs: Record<string, unknown> | undefined
): Promise<ToolDispatchResult> {
  const started = Date.now();
  const args = rawArgs ?? {};

  try {
    if (rawName === 'search_academic_papers') {
      const keywords = typeof args.keywords === 'string' ? args.keywords : '';
      const publication =
        typeof args.publication === 'string' ? args.publication : undefined;
      const maxResults =
        typeof args.max_results === 'number' ? args.max_results : 5;
      const output = await executeAcademicPaperSearch(
        keywords,
        publication,
        maxResults
      );
      const durationMs = Date.now() - started;

      const completeCount = output.papers.filter(
        (p) => p.citationStatus === 'complete'
      ).length;
      const manualCount = output.papers.length - completeCount;
      const summary =
        output.papers.length > 0
          ? `Found ${output.papers.length} ${output.publication} papers via ${output.provider} (${completeCount} complete citations, ${manualCount} need manual info${
              output.cached ? ', cache hit' : ''
            })`
          : `No papers found for "${output.keywords}" in ${output.publication}`;

      return {
        name: 'search_academic_papers',
        status: 'success',
        summary,
        cached: output.cached,
        durationMs,
        llmResponse: {
          keywords: output.keywords,
          publication: output.publication,
          provider: output.provider,
          cached: output.cached,
          paper_count: output.papers.length,
          papers: output.papers.map((p) => ({
            ref_no: p.refNo,
            title: p.title,
            authors: p.authors,
            year: p.year,
            venue: p.venue,
            publisher: p.publisher,
            doi: p.doi,
            official_url: p.officialUrl,
            pdf_url: p.pdfUrl,
            pdf_access: p.pdfAccess,
            citation_status: p.citationStatus,
            missing_fields: p.missingFields,
            ieee_citation: p.formattedCitations.ieee,
            abstract: p.abstract,
          })),
        },
        rawPreview: output.papers
          .map(
            (p) =>
              `Ref [${p.refNo}] ${p.title} (${p.year || 'n.d.'}) — ${p.officialUrl} [${
                p.citationStatus === 'complete'
                  ? 'Citation Complete'
                  : `Missing: ${p.missingFields.join(', ')}`
              }]`
          )
          .join('\n'),
        papers: output.papers,
      };
    }

    if (rawName === 'web_search') {
      const query = typeof args.query === 'string' ? args.query : '';
      const maxResults =
        typeof args.max_results === 'number' ? args.max_results : 5;
      const output = await executeWebSearch(query, maxResults);
      const durationMs = Date.now() - started;

      const summary =
        output.results.length > 0
          ? `Found ${output.results.length} results via ${output.provider}${
              output.cached ? ' (cache hit)' : ''
            }`
          : `No results found for "${output.query}"`;

      return {
        name: 'web_search',
        status: 'success',
        summary,
        cached: output.cached,
        durationMs,
        llmResponse: {
          query: output.query,
          provider: output.provider,
          cached: output.cached,
          result_count: output.results.length,
          results: output.results,
        },
        rawPreview: output.results
          .slice(0, 4)
          .map((r, i) => `${i + 1}. ${r.title} (${r.url})`)
          .join('\n'),
      };
    }

    if (rawName === 'fetch_page') {
      const url = typeof args.url === 'string' ? args.url : '';
      const maxChars = typeof args.max_chars === 'number' ? args.max_chars : 6500;
      const output = await executeFetchPage(url, maxChars);
      const durationMs = Date.now() - started;

      const summary = `Read "${output.title.slice(0, 60)}" (${output.contentLength.toLocaleString()} chars${
        output.truncated ? ', truncated' : ''
      }${output.cached ? ', cache hit' : ''})`;

      return {
        name: 'fetch_page',
        status: 'success',
        summary,
        cached: output.cached,
        durationMs,
        llmResponse: {
          url: output.url,
          final_url: output.finalUrl,
          title: output.title,
          domain: output.domain,
          truncated: output.truncated,
          content: output.text,
        },
        rawPreview: output.excerpt,
        fetchedPage: output.record,
      };
    }

    if (rawName === 'calculator') {
      const expression = typeof args.expression === 'string' ? args.expression : '';
      const output = evaluateExpression(expression);
      const durationMs = Date.now() - started;

      return {
        name: 'calculator',
        status: 'success',
        summary: `${output.expression} = ${output.formatted}`,
        cached: false,
        durationMs,
        llmResponse: {
          expression: output.expression,
          result: output.result,
          formatted: output.formatted,
        },
        rawPreview: `${output.expression} = ${output.formatted}`,
      };
    }

    const durationMs = Date.now() - started;
    const message = `Unknown tool "${rawName}". Available tools: search_academic_papers, web_search, fetch_page, calculator.`;
    return {
      name: 'web_search',
      status: 'error',
      summary: message,
      error: message,
      cached: false,
      durationMs,
      llmResponse: { error: message },
      rawPreview: message,
    };
  } catch (err) {
    const durationMs = Date.now() - started;
    const message = err instanceof Error ? err.message : String(err);
    const safeName: ToolName =
      rawName === 'web_search' ||
      rawName === 'fetch_page' ||
      rawName === 'calculator' ||
      rawName === 'search_academic_papers'
        ? rawName
        : 'web_search';

    return {
      name: safeName,
      status: 'error',
      summary: `Tool error: ${message}`,
      error: message,
      cached: false,
      durationMs,
      llmResponse: {
        error: message,
        recoverable: true,
        hint: 'Adjust arguments or choose an alternative URL/query and continue.',
      },
      rawPreview: message,
    };
  }
}

export function getCacheStats(): CacheStatsResponse {
  const s = searchCache.getStats();
  const a = academicCache.getStats();
  const p = pageCache.getStats();
  const sem = semanticAnswerCache.getStats();
  return {
    searchEntries: s.entries + a.entries,
    pageEntries: p.entries,
    searchHits: s.hits + a.hits,
    pageHits: p.hits,
    semanticEntries: sem.entries,
    semanticHits: sem.hits,
    semanticThreshold: sem.threshold,
    ttlSeconds: s.ttlSeconds,
  };
}

export function clearAllCaches(): CacheStatsResponse {
  searchCache.clear();
  academicCache.clear();
  pageCache.clear();
  semanticAnswerCache.clear();
  return getCacheStats();
}
