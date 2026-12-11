import * as cheerio from 'cheerio';
import type { SearchResultItem } from '../../shared/types.ts';
import { TTLCache } from '../cache.ts';
import { sanitizeEnvValue } from '../env.ts';

export interface WebSearchOutput {
  query: string;
  provider: 'tavily' | 'duckduckgo' | 'wikipedia';
  results: SearchResultItem[];
  cached: boolean;
}

export const searchCache = new TTLCache<Omit<WebSearchOutput, 'cached'>>(250, 15 * 60 * 1000);

const SEARCH_TIMEOUT_MS = 10_000;
const USER_AGENT =
  'Mozilla/5.0 (compatible; CiteLoopResearchAgent/1.0; +https://citeloop.local)';

function decodeDuckDuckGoUrl(rawHref: string): string {
  if (!rawHref) return '';
  try {
    // DDG HTML links often use //duckduckgo.com/l/?uddg=<encoded_url>
    const normalized = rawHref.startsWith('//') ? `https:${rawHref}` : rawHref;
    const parsed = new URL(normalized, 'https://html.duckduckgo.com');
    const uddg = parsed.searchParams.get('uddg');
    if (uddg) {
      return decodeURIComponent(uddg);
    }
    if (parsed.protocol === 'http:' || parsed.protocol === 'https:') {
      return parsed.toString();
    }
    return '';
  } catch {
    return '';
  }
}

async function searchWithTavily(
  query: string,
  maxResults: number,
  apiKey: string
): Promise<SearchResultItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  try {
    const response = await fetch('https://api.tavily.com/search', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/json',
      },
      body: JSON.stringify({
        api_key: apiKey,
        query,
        max_results: maxResults,
        search_depth: 'basic',
        include_answer: false,
      }),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`Tavily search failed with HTTP ${response.status}`);
    }

    const data = (await response.json()) as {
      results?: Array<{ title?: string; url?: string; content?: string }>;
    };

    return (data.results ?? [])
      .filter((r) => typeof r.url === 'string' && r.url.startsWith('http'))
      .slice(0, maxResults)
      .map((r) => ({
        title: (r.title || r.url || 'Untitled').trim(),
        url: r.url!.trim(),
        snippet: (r.content || '').trim().slice(0, 320),
        source: 'tavily',
      }));
  } finally {
    clearTimeout(timer);
  }
}

async function searchWithDuckDuckGo(
  query: string,
  maxResults: number
): Promise<SearchResultItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  try {
    const body = new URLSearchParams({ q: query, kl: 'us-en' });
    const response = await fetch('https://html.duckduckgo.com/html/', {
      method: 'POST',
      headers: {
        'Content-Type': 'application/x-www-form-urlencoded',
        'User-Agent': USER_AGENT,
        Accept: 'text/html,application/xhtml+xml',
      },
      body: body.toString(),
      signal: controller.signal,
    });

    if (!response.ok) {
      throw new Error(`DuckDuckGo HTML search returned HTTP ${response.status}`);
    }

    const html = await response.text();
    const $ = cheerio.load(html);
    const results: SearchResultItem[] = [];
    const seen = new Set<string>();

    $('.result').each((_, el) => {
      if (results.length >= maxResults) return false;
      const anchor = $(el).find('a.result__a').first();
      const rawHref = anchor.attr('href') ?? '';
      const url = decodeDuckDuckGoUrl(rawHref);
      const title = anchor.text().replace(/\s+/g, ' ').trim();
      const snippet = $(el)
        .find('.result__snippet')
        .first()
        .text()
        .replace(/\s+/g, ' ')
        .trim();

      if (url && title && !seen.has(url) && /^https?:\/\//i.test(url)) {
        seen.add(url);
        results.push({
          title,
          url,
          snippet: snippet.slice(0, 320),
          source: 'duckduckgo',
        });
      }
      return undefined;
    });

    return results;
  } finally {
    clearTimeout(timer);
  }
}

async function searchWithWikipedia(
  query: string,
  maxResults: number
): Promise<SearchResultItem[]> {
  const controller = new AbortController();
  const timer = setTimeout(() => controller.abort(), SEARCH_TIMEOUT_MS);
  try {
    const endpoint = `https://en.wikipedia.org/w/api.php?action=query&list=search&srsearch=${encodeURIComponent(
      query
    )}&srlimit=${maxResults}&format=json&utf8=1`;
    const response = await fetch(endpoint, {
      headers: { 'User-Agent': USER_AGENT },
      signal: controller.signal,
    });
    if (!response.ok) {
      throw new Error(`Wikipedia search returned HTTP ${response.status}`);
    }
    const data = (await response.json()) as {
      query?: {
        search?: Array<{ title: string; snippet?: string }>;
      };
    };

    return (data.query?.search ?? []).slice(0, maxResults).map((item) => {
      const slug = encodeURIComponent(item.title.replace(/ /g, '_'));
      const cleanSnippet = cheerio.load(item.snippet ?? '').text().replace(/\s+/g, ' ').trim();
      return {
        title: `${item.title} — Wikipedia`,
        url: `https://en.wikipedia.org/wiki/${slug}`,
        snippet: cleanSnippet.slice(0, 320),
        source: 'wikipedia',
      };
    });
  } finally {
    clearTimeout(timer);
  }
}

export async function executeWebSearch(
  query: string,
  maxResults = 5
): Promise<WebSearchOutput> {
  const trimmed = (query ?? '').trim();
  if (!trimmed) {
    throw new Error('web_search requires a non-empty query string');
  }
  const boundedMax = Math.max(1, Math.min(8, Math.floor(maxResults || 5)));
  const cacheKey = `search:${trimmed}::${boundedMax}`;

  const cached = searchCache.get(cacheKey);
  if (cached) {
    return { ...cached, cached: true };
  }

  const tavilyKey = sanitizeEnvValue(process.env.TAVILY_API_KEY);
  let provider: WebSearchOutput['provider'] = 'duckduckgo';
  let results: SearchResultItem[] = [];
  const errors: string[] = [];

  if (tavilyKey) {
    try {
      results = await searchWithTavily(trimmed, boundedMax, tavilyKey);
      provider = 'tavily';
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (results.length === 0) {
    try {
      results = await searchWithDuckDuckGo(trimmed, boundedMax);
      provider = 'duckduckgo';
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (results.length === 0) {
    try {
      results = await searchWithWikipedia(trimmed, boundedMax);
      provider = 'wikipedia';
    } catch (err) {
      errors.push(err instanceof Error ? err.message : String(err));
    }
  }

  if (results.length === 0 && errors.length > 0) {
    throw new Error(`All web search providers failed: ${errors.join('; ')}`);
  }

  const output: Omit<WebSearchOutput, 'cached'> = {
    query: trimmed,
    provider,
    results,
  };

  if (results.length > 0) {
    searchCache.set(cacheKey, output);
  }

  return { ...output, cached: false };
}
