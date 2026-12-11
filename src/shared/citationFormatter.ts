import type { AcademicPaperRecord, CitationFieldName } from './types.ts';

function formatIEEEAuthor(fullName: string): string {
  const cleaned = fullName.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  if (cleaned.includes(',')) {
    const [last, first] = cleaned.split(',').map((s) => s.trim());
    const initials = (first || '')
      .split(/\s+/)
      .filter(Boolean)
      .map((part) => `${part[0].toUpperCase()}.`)
      .join(' ');
    return initials ? `${initials} ${last}` : last;
  }
  const parts = cleaned.split(' ');
  if (parts.length === 1) return parts[0];
  const last = parts[parts.length - 1];
  const initials = parts
    .slice(0, -1)
    .map((p) => `${p[0].toUpperCase()}.`)
    .join(' ');
  return `${initials} ${last}`;
}

function formatAPAAuthor(fullName: string): string {
  const cleaned = fullName.trim().replace(/\s+/g, ' ');
  if (!cleaned) return '';
  if (cleaned.includes(',')) return cleaned;
  const parts = cleaned.split(' ');
  if (parts.length === 1) return parts[0];
  const last = parts[parts.length - 1];
  const initials = parts
    .slice(0, -1)
    .map((p) => `${p[0].toUpperCase()}.`)
    .join(' ');
  return `${last}, ${initials}`;
}

export function detectMissingCitationFields(paper: {
  authors: string[];
  year: string;
  venue: string;
  doi: string;
  volume: string;
  pages: string;
}): CitationFieldName[] {
  const missing: CitationFieldName[] = [];
  if (!paper.authors || paper.authors.filter((a) => a.trim()).length === 0) {
    missing.push('authors');
  }
  if (!paper.year || !/^\d{4}$/.test(paper.year.trim())) {
    missing.push('year');
  }
  if (!paper.venue || !paper.venue.trim()) {
    missing.push('venue');
  }
  if (!paper.doi || !paper.doi.trim()) {
    missing.push('doi');
  }
  if (!paper.volume || !paper.volume.trim()) {
    missing.push('volume');
  }
  if (!paper.pages || !paper.pages.trim()) {
    missing.push('pages');
  }
  return missing;
}

export function formatIEEECitation(paper: {
  refNo: number;
  title: string;
  authors: string[];
  year: string;
  venue: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  officialUrl: string;
}): string {
  const cleanAuthors = paper.authors.map(formatIEEEAuthor).filter(Boolean);
  let authorStr = '[Author Needed]';
  if (cleanAuthors.length === 1) {
    authorStr = cleanAuthors[0];
  } else if (cleanAuthors.length === 2) {
    authorStr = `${cleanAuthors[0]} and ${cleanAuthors[1]}`;
  } else if (cleanAuthors.length > 2 && cleanAuthors.length <= 6) {
    authorStr = `${cleanAuthors.slice(0, -1).join(', ')}, and ${cleanAuthors[cleanAuthors.length - 1]}`;
  } else if (cleanAuthors.length > 6) {
    authorStr = `${cleanAuthors[0]} et al.`;
  }

  const segments: string[] = [`[${paper.refNo}] ${authorStr}, "${paper.title},"`];
  if (paper.venue.trim()) {
    segments.push(`${paper.venue.trim()},`);
  }
  if (paper.volume.trim()) {
    segments.push(`vol. ${paper.volume.trim()},`);
  }
  if (paper.issue.trim()) {
    segments.push(`no. ${paper.issue.trim()},`);
  }
  if (paper.pages.trim()) {
    segments.push(`pp. ${paper.pages.trim()},`);
  }
  segments.push(`${paper.year.trim() || '[Year Needed]'}.`);
  if (paper.doi.trim()) {
    segments.push(`doi: ${paper.doi.trim()}.`);
  } else if (paper.officialUrl.trim()) {
    segments.push(`[Online]. Available: ${paper.officialUrl.trim()}`);
  }
  return segments.join(' ').replace(/,\./g, '.');
}

export function formatAPACitation(paper: {
  title: string;
  authors: string[];
  year: string;
  venue: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  officialUrl: string;
}): string {
  const cleanAuthors = paper.authors.map(formatAPAAuthor).filter(Boolean);
  let authorStr = '[Author Needed]';
  if (cleanAuthors.length === 1) {
    authorStr = cleanAuthors[0];
  } else if (cleanAuthors.length === 2) {
    authorStr = `${cleanAuthors[0]}, & ${cleanAuthors[1]}`;
  } else if (cleanAuthors.length > 2) {
    authorStr = `${cleanAuthors.slice(0, 5).join(', ')}, & ${cleanAuthors[cleanAuthors.length - 1]}`;
  }

  const yearStr = paper.year.trim() || 'n.d.';
  const venuePart = paper.venue.trim() ? ` ${paper.venue.trim()}` : '';
  const volIssue = paper.volume.trim()
    ? `, ${paper.volume.trim()}${paper.issue.trim() ? `(${paper.issue.trim()})` : ''}`
    : '';
  const pagesPart = paper.pages.trim() ? `, ${paper.pages.trim()}` : '';
  const linkPart = paper.doi.trim()
    ? ` https://doi.org/${paper.doi.trim().replace(/^https?:\/\/doi\.org\//i, '')}`
    : paper.officialUrl.trim()
      ? ` ${paper.officialUrl.trim()}`
      : '';

  return `${authorStr} (${yearStr}). ${paper.title}.${venuePart}${volIssue}${pagesPart}.${linkPart}`.trim();
}

export function formatBibTeX(paper: {
  refNo: number;
  title: string;
  authors: string[];
  year: string;
  venue: string;
  publisher: string;
  volume: string;
  issue: string;
  pages: string;
  doi: string;
  officialUrl: string;
}): string {
  const firstAuthorLast = (paper.authors[0] || `ref${paper.refNo}`)
    .trim()
    .split(/\s+/)
    .pop()
    ?.toLowerCase()
    .replace(/[^a-z0-9]/g, '') || `ref${paper.refNo}`;
  const citeKey = `${firstAuthorLast}${paper.year.trim() || 'nd'}_ref${paper.refNo}`;

  const lines = [
    `@article{${citeKey},`,
    `  author    = {${paper.authors.filter(Boolean).join(' and ') || 'Unknown'}},`,
    `  title     = {${paper.title}},`,
    `  journal   = {${paper.venue.trim() || paper.publisher.trim() || 'Unknown'}},`,
    `  year      = {${paper.year.trim() || 'n.d.'}},`,
  ];
  if (paper.volume.trim()) lines.push(`  volume    = {${paper.volume.trim()}},`);
  if (paper.issue.trim()) lines.push(`  number    = {${paper.issue.trim()}},`);
  if (paper.pages.trim()) lines.push(`  pages     = {${paper.pages.trim()}},`);
  if (paper.publisher.trim()) lines.push(`  publisher = {${paper.publisher.trim()}},`);
  if (paper.doi.trim()) lines.push(`  doi       = {${paper.doi.trim()}},`);
  if (paper.officialUrl.trim()) lines.push(`  url       = {${paper.officialUrl.trim()}},`);
  lines.push('}');
  return lines.join('\n');
}

export function recomputePaperCitation(paper: AcademicPaperRecord): AcademicPaperRecord {
  const missingFields = detectMissingCitationFields(paper);
  // Required core fields for a complete anti-plagiarism citation: authors, year, venue, and doi
  // Volume/pages are flagged as missing when absent so the user is prompted to complete them for full IEEE compliance
  const citationStatus: AcademicPaperRecord['citationStatus'] =
    missingFields.length === 0 ? 'complete' : 'needs_manual_input';

  return {
    ...paper,
    missingFields,
    citationStatus,
    formattedCitations: {
      ieee: formatIEEECitation(paper),
      apa: formatAPACitation(paper),
      bibtex: formatBibTeX(paper),
    },
  };
}
