import { describe, expect, it } from 'vitest';
import type { FinalAnswerPayload } from '../src/shared/types.ts';
import { resolveGeminiModel, sanitizeEnvValue } from '../src/server/env.ts';
import { SemanticAnswerCache } from '../src/server/semanticCache.ts';

const MOCK_PAYLOAD: FinalAnswerPayload = {
  answer: 'Server-Sent Events (SSE) streams server updates over HTTP [1]. 24,000 / 8 = 3,000.',
  citations: [
    {
      index: 1,
      url: 'https://en.wikipedia.org/wiki/Server-sent_events',
      title: 'Server-sent events — Wikipedia',
      domain: 'en.wikipedia.org',
      excerpt: 'Server-Sent Events is a server push technology over HTTP.',
    },
  ],
  citationAudit: {
    fetchedCount: 1,
    citedCount: 1,
    removedUnfetchedUrls: [],
  },
  fetchedPages: [],
  stepsUsed: 3,
  maxSteps: 8,
  stepLimitReached: false,
  tokenUsage: {
    promptTokens: 2000,
    outputTokens: 400,
    totalTokens: 2400,
    budget: 24000,
    budgetExceeded: false,
  },
  engine: 'custom-react',
  model: 'gemini-4-hydrogen',
  demoMode: false,
  cacheHits: 0,
  durationMs: 3200,
  stopReason: 'completed',
};

describe('env & model sanitization', () => {
  it('strips accidental single/double quotes and whitespace from secrets', () => {
    expect(sanitizeEnvValue('"gemini-4-hydrogen"')).toBe('gemini-4-hydrogen');
    expect(sanitizeEnvValue(" 'tvly-abc123' ")).toBe('tvly-abc123');
    expect(sanitizeEnvValue('""gemini-4-hydrogen""')).toBe('gemini-4-hydrogen');
  });

  it('resolves valid Gemini models, strips models/ prefix, and rejects invalid or deprecated models', () => {
    expect(resolveGeminiModel('"gemini-4-hydrogen"')).toBe('gemini-4-hydrogen');
    expect(resolveGeminiModel('models/gemini-4-hydrogen')).toBe('gemini-4-hydrogen');
    expect(resolveGeminiModel('gemini-2.0-flash')).toBe('gemini-4-hydrogen');
    expect(resolveGeminiModel('invalid model with spaces!!')).toBe('gemini-4-hydrogen');
    expect(resolveGeminiModel(undefined)).toBe('gemini-4-hydrogen');
  });
});

describe('SemanticAnswerCache', () => {
  it('returns semantic hit via dense embedding cosine similarity for paraphrased questions', async () => {
    const fakeEmbedder = async (text: string): Promise<number[]> => {
      const lower = text.toLowerCase();
      if (lower.includes('python') && lower.includes('rust')) {
        return lower.includes('compare') ? [0.91, 0.4, 0.1] : [0.89, 0.43, 0.12];
      }
      return [0.05, 0.1, 0.99];
    };

    const cache = new SemanticAnswerCache({
      embedder: fakeEmbedder,
      embeddingThreshold: 0.85,
    });

    await cache.store(
      'Compare the official release years of Python and Rust and calculate the gap.',
      'live',
      MOCK_PAYLOAD
    );

    const hit = await cache.lookup(
      'When were Python and Rust first launched? Compute the difference in release years.',
      'live'
    );
    expect(hit).not.toBeNull();
    expect(hit?.method).toBe('embedding');
    expect(hit?.similarity).toBeGreaterThan(0.95);
    expect(hit?.entry.payload.answer).toBe(MOCK_PAYLOAD.answer);

    const miss = await cache.lookup('What is the boiling point of liquid nitrogen?', 'live');
    expect(miss).toBeNull();
  });

  it('falls back cleanly to lexical similarity when embeddings are unavailable', async () => {
    const cache = new SemanticAnswerCache({
      embedder: async () => null,
      lexicalThreshold: 0.55,
    });

    await cache.store(
      'What is Server-Sent Events (SSE) and what is 24000 / 8?',
      'live',
      MOCK_PAYLOAD
    );

    const hit = await cache.lookup(
      'Explain Server-Sent Events and compute 24000 divided by 8',
      'live'
    );
    expect(hit).not.toBeNull();
    expect(hit?.method).toBe('lexical');
    expect(cache.getStats().hits).toBe(1);
  });

  it('prevents false semantic collisions when numeric values differ', async () => {
    const cache = new SemanticAnswerCache({
      embedder: async () => [1, 0, 0], // identical vectors on purpose
      embeddingThreshold: 0.85,
    });

    await cache.store(
      'What is Server-Sent Events and what is 24000 / 8?',
      'live',
      MOCK_PAYLOAD
    );

    const differentNumbers = await cache.lookup(
      'What is Server-Sent Events and what is 12000 / 4?',
      'live'
    );
    expect(differentNumbers).toBeNull();
  });

  it('isolates live and demo scopes and clears stats cleanly', async () => {
    const cache = new SemanticAnswerCache({
      embedder: async () => [1, 0, 0],
    });

    await cache.store('Explain ReAct loop', 'demo', MOCK_PAYLOAD);
    expect(await cache.lookup('Explain ReAct loop', 'live')).toBeNull();
    expect(await cache.lookup('Explain ReAct loop', 'demo')).not.toBeNull();

    cache.clear();
    expect(cache.getStats().entries).toBe(0);
    expect(cache.getStats().hits).toBe(0);
  });
});
