import * as cheerio from 'cheerio';
import type { FetchedPageRecord } from '../../shared/types.ts';
import { TTLCache } from '../cache.ts';
import { assertPublicUrl } from './ssrf.ts';

export interface FetchPageOutput {
  url: string;
  finalUrl: string;
  title: string;
  domain: string;
  text: string;
  excerpt: string;
  contentLength: number;
  truncated: boolean;
  cached: boolean;
  record: FetchedPageRecord;
}

export const pageCache = new TTLCache<Omit<FetchPageOutput, 'cached'>>(150, 15 * 60 * 1000);

const FETCH_TIMEOUT_MS = 10_000;
const MAX_RESPONSE_BYTES = 1.5 * 1024 * 1024; // 1.5 MB
const MAX_REDIRECTS = 3;
const DEFAULT_MAX_CHARS = 6500;
const USER_AGENT =
  'Mozilla/5.0 (compatible; CiteLoopResearchAgent/1.0; +https://citeloop.local)';

export function extractCleanTextFromHtml(
  html: string,
  fallbackTitle: string
): { title: string; text: string } {
  const $ = cheerio.load(html);

  const rawTitle =
    $('meta[property="og:title"]').attr('content') ||
    $('title').first().text() ||
    $('h1').first().text() ||
    fallbackTitle;

  const title = rawTitle.replace(/\s+/g, ' ').trim() || fallbackTitle;

  // Strip non-content elements
  $(
    'script, style, noscript, iframe, svg, canvas, nav, footer, header, aside, form, button, input, select, textarea, [aria-hidden="true"], .cookie-banner, .advertisement, .ad'
  ).remove();

  // Prefer semantic main/article container when substantial
  const mainCandidate = $('article, main, [role="main"]').first();
  const root =
    mainCandidate.length > 0 && mainCandidate.text().trim().length > 250
      ? mainCandidate
      : $('body');

  // Preserve readable paragraph breaks
  root.find('p, h1, h2, h3, h4, li, tr, blockquote, pre').each((_, el) => {
    $(el).append('\n');
  });

  const text = root
    .text()
    .replace(/\r/g, '\n')
    .replace(/[ \t]+/g, ' ')
    .replace(/\n{3,}/g, '\n\n')
    .split('\n')
    .map((line) => line.trim())
    .filter((line) => line.length > 0)
    .join('\n');

  return { title, text };
}

async function fetchWithValidatedRedirects(
  initialUrl: string
): Promise<{ response: Response; finalUrl: string }> {
  let currentUrl = initialUrl;

  for (let redirectCount = 0; redirectCount <= MAX_REDIRECTS; redirectCount += 1) {
    const validatedUrl = await assertPublicUrl(currentUrl);
    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), FETCH_TIMEOUT_MS);

    try {
      const response = await fetch(validatedUrl.toString(), {
        method: 'GET',
        headers: {
          'User-Agent': USER_AGENT,
          Accept: 'text/html, text/plain, application/xhtml+xml;q=0.9, */*;q=0.5',
          'Accept-Language': 'en-US,en;q=0.9',
        },
        redirect: 'manual',
        signal: controller.signal,
      });

      if (response.status >= 300 && response.status < 400) {
        const location = response.headers.get('location');
        if (!location) {
          throw new Error(`Redirect (${response.status}) missing Location header`);
        }
        currentUrl = new URL(location, validatedUrl).toString();
        continue;
      }

      return { response, finalUrl: validatedUrl.toString() };
    } finally {
      clearTimeout(timer);
    }
  }

  throw new Error(`Exceeded maximum redirect limit (${MAX_REDIRECTS})`);
}

async function readLimitedText(response: Response, maxBytes: number): Promise<string> {
  const reader = response.body?.getReader();
  if (!reader) {
    return (await response.text()).slice(0, maxBytes);
  }

  const chunks: Uint8Array[] = [];
  let totalBytes = 0;

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    if (!value) continue;

    if (totalBytes + value.byteLength > maxBytes) {
      const remaining = maxBytes - totalBytes;
      if (remaining > 0) {
        chunks.push(value.subarray(0, remaining));
      }
      await reader.cancel();
      break;
    }

    chunks.push(value);
    totalBytes += value.byteLength;
  }

  const combined = new Uint8Array(
    chunks.reduce((acc, chunk) => acc + chunk.byteLength, 0)
  );
  let offset = 0;
  for (const chunk of chunks) {
    combined.set(chunk, offset);
    offset += chunk.byteLength;
  }

  return new TextDecoder('utf-8', { fatal: false }).decode(combined);
}

export async function executeFetchPage(
  rawUrl: string,
  maxChars = DEFAULT_MAX_CHARS
): Promise<FetchPageOutput> {
  const boundedMaxChars = Math.max(800, Math.min(12_000, Math.floor(maxChars || DEFAULT_MAX_CHARS)));
  const validated = await assertPublicUrl(rawUrl);
  const canonicalUrl = validated.toString();
  const cacheKey = `page:${canonicalUrl}::${boundedMaxChars}`;

  const cached = pageCache.get(cacheKey);
  if (cached) {
    return {
      ...cached,
      cached: true,
      record: { ...cached.record, cached: true },
    };
  }

  const { response, finalUrl } = await fetchWithValidatedRedirects(canonicalUrl);

  if (!response.ok) {
    throw new Error(`Failed to fetch page (HTTP ${response.status} ${response.statusText})`);
  }

  const contentType = (response.headers.get('content-type') || '').toLowerCase();
  const isTextLike =
    contentType.includes('text/') ||
    contentType.includes('application/xhtml') ||
    contentType.includes('application/json') ||
    contentType.includes('application/xml') ||
    contentType === '';

  if (!isTextLike) {
    throw new Error(`Unsupported content type "${contentType}". Only HTML and text pages can be read.`);
  }

  const rawBody = await readLimitedText(response, MAX_RESPONSE_BYTES);
  const finalParsed = new URL(finalUrl);
  const domain = finalParsed.hostname.replace(/^www\./, '');

  let title = domain;
  let cleanedText = '';

  if (contentType.includes('text/plain') || contentType.includes('application/json')) {
    cleanedText = rawBody.replace(/\r/g, '\n').replace(/\n{3,}/g, '\n\n').trim();
  } else {
    const extracted = extractCleanTextFromHtml(rawBody, domain);
    title = extracted.title;
    cleanedText = extracted.text;
  }

  if (!cleanedText || cleanedText.length < 20) {
    throw new Error('Fetched page contained no readable text content');
  }

  const truncated = cleanedText.length > boundedMaxChars;
  const finalText = truncated
    ? `${cleanedText.slice(0, boundedMaxChars)}\n...[truncated at ${boundedMaxChars} characters]`
    : cleanedText;

  const excerpt = cleanedText.replace(/\s+/g, ' ').slice(0, 240).trim();
  const record: FetchedPageRecord = {
    url: canonicalUrl,
    finalUrl,
    title,
    domain,
    excerpt,
    contentLength: cleanedText.length,
    truncated,
    fetchedAt: new Date().toISOString(),
    cached: false,
  };

  const output: Omit<FetchPageOutput, 'cached'> = {
    url: canonicalUrl,
    finalUrl,
    title,
    domain,
    text: finalText,
    excerpt,
    contentLength: cleanedText.length,
    truncated,
    record,
  };

  pageCache.set(cacheKey, output);
  return { ...output, cached: false };
}
