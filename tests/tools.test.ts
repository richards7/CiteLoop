import { describe, expect, it } from 'vitest';
import { TTLCache } from '../src/server/cache.ts';
import { evaluateExpression } from '../src/server/tools/calculator.ts';
import { extractCleanTextFromHtml } from '../src/server/tools/fetchPage.ts';
import {
  isPrivateOrReservedIP,
  parseAndValidatePublicUrlSyntax,
} from '../src/server/tools/ssrf.ts';

describe('calculator tool', () => {
  it('evaluates arithmetic, precedence, parentheses, and exponents accurately', () => {
    expect(evaluateExpression('2 + 3 * 4').result).toBe(14);
    expect(evaluateExpression('(2 + 3) * 4').result).toBe(20);
    expect(evaluateExpression('2 ^ 3 ^ 2').result).toBe(512);
    expect(evaluateExpression('(450 - 300) / 300 * 100').result).toBe(50);
  });

  it('supports math functions, constants, and percentages', () => {
    expect(evaluateExpression('sqrt(144) + round(3.14159, 2)').result).toBe(15.14);
    expect(evaluateExpression('max(10, 25, 18) - min(4, 9)').result).toBe(21);
    expect(evaluateExpression('200 * 15%').result).toBe(30);
    expect(evaluateExpression('round(PI, 4)').result).toBe(3.1416);
  });

  it('throws recoverable errors on division by zero or invalid/unsafe inputs', () => {
    expect(() => evaluateExpression('10 / 0')).toThrow(/Division by zero/i);
    expect(() => evaluateExpression('process.exit(1)')).toThrow();
    expect(() => evaluateExpression('require("fs")')).toThrow();
    expect(() => evaluateExpression('')).toThrow();
  });
});

describe('SSRF URL guard', () => {
  it('allows valid public http and https URLs', () => {
    const parsed = parseAndValidatePublicUrlSyntax('https://en.wikipedia.org/wiki/ReAct');
    expect(parsed.hostname).toBe('en.wikipedia.org');
  });

  it('blocks non-http schemes and private/loopback/metadata hosts', () => {
    expect(() => parseAndValidatePublicUrlSyntax('file:///etc/passwd')).toThrow(/protocol/i);
    expect(() => parseAndValidatePublicUrlSyntax('javascript:alert(1)')).toThrow(/protocol/i);
    expect(() => parseAndValidatePublicUrlSyntax('http://localhost:3000/api')).toThrow(/Blocked/i);
    expect(() => parseAndValidatePublicUrlSyntax('http://127.0.0.1/admin')).toThrow(/Blocked/i);
    expect(() => parseAndValidatePublicUrlSyntax('http://169.254.169.254/latest/meta-data')).toThrow(/Blocked/i);
    expect(() => parseAndValidatePublicUrlSyntax('http://10.0.0.5/internal')).toThrow(/Blocked/i);
    expect(() => parseAndValidatePublicUrlSyntax('http://192.168.1.10/')).toThrow(/Blocked/i);
  });

  it('correctly identifies private and public IPs', () => {
    expect(isPrivateOrReservedIP('127.0.0.1')).toBe(true);
    expect(isPrivateOrReservedIP('172.16.0.4')).toBe(true);
    expect(isPrivateOrReservedIP('::1')).toBe(true);
    expect(isPrivateOrReservedIP('93.184.216.34')).toBe(false);
  });
});

describe('HTML page text extraction', () => {
  it('strips scripts, styles, nav, and footer while keeping clean main article text', () => {
    const html = `
      <html>
        <head>
          <title>Clean Research Page</title>
          <style>body { color: red; }</style>
        </head>
        <body>
          <nav>Home | Pricing | Login</nav>
          <article>
            <h1>Primary Study</h1>
            <p>Interleaving reasoning and acting improves factual grounding across complex tasks.</p>
            <p>Each step validates observations directly against retrieved documents and calculations.</p>
            <p>Additional experimental findings confirm reduced hallucination rates across benchmarks.</p>
          </article>
          <script>window.evil = true;</script>
          <footer>Copyright 2026</footer>
        </body>
      </html>
    `;
    const result = extractCleanTextFromHtml(html, 'fallback');
    expect(result.title).toBe('Clean Research Page');
    expect(result.text).toContain('Primary Study');
    expect(result.text).toContain('Interleaving reasoning and acting');
    expect(result.text).not.toContain('window.evil');
    expect(result.text).not.toContain('Copyright 2026');
    expect(result.text).not.toContain('Pricing');
  });
});

describe('TTLCache', () => {
  it('caches hits, tracks stats, evicts LRU entries, and expires old keys', async () => {
    const cache = new TTLCache<string>(2, 60);
    expect(cache.get('alpha')).toBeUndefined();

    cache.set('alpha', 'first');
    cache.set('beta', 'second');
    expect(cache.get('ALPHA')).toBe('first'); // case-insensitive & refreshes LRU
    expect(cache.getStats().hits).toBe(1);

    cache.set('gamma', 'third'); // evicts beta
    expect(cache.get('beta')).toBeUndefined();
    expect(cache.get('gamma')).toBe('third');

    await new Promise((r) => setTimeout(r, 80));
    expect(cache.get('gamma')).toBeUndefined();
  });
});
