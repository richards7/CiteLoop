import type { CitationAudit, CitationItem, FetchedPageRecord } from '../../shared/types.ts';

export function normalizeUrlForComparison(rawUrl: string): string {
  try {
    const u = new URL(rawUrl.trim());
    u.hash = '';
    const pathname = u.pathname.replace(/\/+$/, '') || '/';
    return `${u.protocol}//${u.hostname.toLowerCase()}${u.port ? `:${u.port}` : ''}${pathname}${u.search}`;
  } catch {
    return rawUrl.trim().replace(/\/+$/, '').toLowerCase();
  }
}

export interface CitationVerificationResult {
  sanitizedAnswer: string;
  citations: CitationItem[];
  audit: CitationAudit;
}

/**
 * Enforces Requirement #5: The final answer must cite ONLY URLs that the agent
 * actually fetched via `fetch_page`.
 *
 * - Builds a lookup map from both `url` and `finalUrl` of every fetched page.
 * - Replaces any markdown link `[label](url)` or bare URL pointing to an unfetched
 *   URL with plain text (removing the unfetched URL) and records it in `removedUnfetchedUrls`.
 * - Converts verified inline URLs into clean numbered citations `[1]`, `[2]`, etc.
 * - Ensures any `[n]` references stay strictly within the verified fetched list.
 */
export function enforceFetchedCitations(
  rawAnswer: string,
  fetchedPages: FetchedPageRecord[]
): CitationVerificationResult {
  const normalizedToPage = new Map<string, FetchedPageRecord>();
  const uniqueFetchedPages: FetchedPageRecord[] = [];
  const seenCanonicals = new Set<string>();

  for (const page of fetchedPages) {
    const normPrimary = normalizeUrlForComparison(page.url);
    const normFinal = normalizeUrlForComparison(page.finalUrl);

    if (!seenCanonicals.has(normFinal)) {
      seenCanonicals.add(normFinal);
      uniqueFetchedPages.push(page);
    }

    const canonicalPage =
      normalizedToPage.get(normFinal) || normalizedToPage.get(normPrimary) || page;
    normalizedToPage.set(normPrimary, canonicalPage);
    normalizedToPage.set(normFinal, canonicalPage);
  }

  // Assign deterministic 1-based indices to fetched pages as they are cited
  const assignedIndexByCanonical = new Map<string, number>();
  const citations: CitationItem[] = [];
  const removedUnfetchedUrls: string[] = [];

  const getOrAssignCitationIndex = (page: FetchedPageRecord): number => {
    const key = normalizeUrlForComparison(page.finalUrl);
    const existing = assignedIndexByCanonical.get(key);
    if (existing !== undefined) return existing;
    const nextIndex = citations.length + 1;
    assignedIndexByCanonical.set(key, nextIndex);
    citations.push({
      index: nextIndex,
      url: page.finalUrl,
      title: page.title,
      domain: page.domain,
      excerpt: page.excerpt,
    });
    return nextIndex;
  };

  // Pre-register fetched pages by order so `[1]`, `[2]` references from the model match fetched order
  const orderedFetchedCitations: CitationItem[] = uniqueFetchedPages.map((page, idx) => ({
    index: idx + 1,
    url: page.finalUrl,
    title: page.title,
    domain: page.domain,
    excerpt: page.excerpt,
  }));

  // Strip any "Sources" / "References" footer the model appended manually so we render a single verified source section
  let working = rawAnswer
    .replace(/\n+(?:#{1,3}\s*)?(?:Sources|References|Citations)\s*:?\s*\n[\s\S]*$/i, '')
    .trim();

  // 1. Inspect markdown links: [label](https://...)
  working = working.replace(/\[([^\]]+)\]\((https?:\/\/[^\s)]+)\)/g, (_match, label: string, url: string) => {
    const norm = normalizeUrlForComparison(url);
    const fetched = normalizedToPage.get(norm);
    if (fetched) {
      const idx =
        orderedFetchedCitations.findIndex(
          (c) => normalizeUrlForComparison(c.url) === normalizeUrlForComparison(fetched.finalUrl)
        ) + 1;
      getOrAssignCitationIndex(fetched);
      // If label is just a number or URL, replace with clean [n]
      if (/^\d+$/.test(label.trim()) || label.trim().startsWith('http')) {
        return `[${idx}]`;
      }
      return `${label} [${idx}]`;
    }
    removedUnfetchedUrls.push(url);
    return label.startsWith('http') ? '(unverified source removed)' : label;
  });

  // 2. Inspect remaining bare URLs: https://...
  working = working.replace(/(https?:\/\/[^\s)\]>,"']+)/g, (rawUrl: string) => {
    const cleanUrl = rawUrl.replace(/[.,;:!?]+$/, '');
    const trailingPunct = rawUrl.slice(cleanUrl.length);
    const norm = normalizeUrlForComparison(cleanUrl);
    const fetched = normalizedToPage.get(norm);
    if (fetched) {
      const idx =
        orderedFetchedCitations.findIndex(
          (c) => normalizeUrlForComparison(c.url) === normalizeUrlForComparison(fetched.finalUrl)
        ) + 1;
      getOrAssignCitationIndex(fetched);
      return `[${idx}]${trailingPunct}`;
    }
    removedUnfetchedUrls.push(cleanUrl);
    return `[unverified source removed]${trailingPunct}`;
  });

  // 3. Validate numeric bracket citations like [1], [2], [9]
  const referencedIndices = new Set<number>();
  working = working.replace(/\[(\d+)\]/g, (match, numStr: string) => {
    const num = Number(numStr);
    if (num >= 1 && num <= orderedFetchedCitations.length) {
      referencedIndices.add(num);
      return match;
    }
    return '';
  });

  // Build final verified citation list:
  // Include every fetched page that was referenced, or if the model wrote prose using fetched pages
  // without explicit brackets, list the fetched pages used in the session (strictly fetched only).
  let finalCitations: CitationItem[];
  if (referencedIndices.size > 0) {
    // Remap indices densely (1..K) so there are no gaps like [1], [3]
    const sortedUsed = Array.from(referencedIndices).sort((a, b) => a - b);
    const remap = new Map<number, number>();
    finalCitations = sortedUsed.map((oldIdx, i) => {
      const newIdx = i + 1;
      remap.set(oldIdx, newIdx);
      const original = orderedFetchedCitations[oldIdx - 1];
      return { ...original, index: newIdx };
    });

    working = working.replace(/\[(\d+)\]/g, (_match, numStr: string) => {
      const mapped = remap.get(Number(numStr));
      return mapped ? `[${mapped}]` : '';
    });
  } else {
    finalCitations = orderedFetchedCitations;
  }

  return {
    sanitizedAnswer: working.trim(),
    citations: finalCitations,
    audit: {
      fetchedCount: uniqueFetchedPages.length,
      citedCount: finalCitations.length,
      removedUnfetchedUrls: Array.from(new Set(removedUnfetchedUrls)),
    },
  };
}
