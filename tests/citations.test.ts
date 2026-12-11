import { describe, expect, it } from 'vitest';
import type { FetchedPageRecord } from '../src/shared/types.ts';
import { enforceFetchedCitations } from '../src/server/agent/citations.ts';

const MOCK_FETCHED: FetchedPageRecord[] = [
  {
    url: 'https://arxiv.org/abs/2210.03629/',
    finalUrl: 'https://arxiv.org/abs/2210.03629',
    title: 'ReAct: Synergizing Reasoning and Acting in Language Models',
    domain: 'arxiv.org',
    excerpt: 'Reasoning traces help the model induce, track, and update action plans.',
    contentLength: 3400,
    truncated: false,
    fetchedAt: '2026-12-11T00:00:00.000Z',
    cached: false,
  },
  {
    url: 'https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events',
    finalUrl: 'https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events',
    title: 'Server-sent events — MDN Web Docs',
    domain: 'developer.mozilla.org',
    excerpt: 'SSE enables unidirectional server-to-client streaming over standard HTTP.',
    contentLength: 4200,
    truncated: false,
    fetchedAt: '2026-12-11T00:01:00.000Z',
    cached: false,
  },
];

describe('enforceFetchedCitations', () => {
  it('keeps fetched URLs, converts them to numbered references, and strips unfetched URLs', () => {
    const raw = [
      'ReAct interleaves reasoning with tool actions [1] and streams over HTTP (https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events).',
      'Some unverified claim from [Hallucinated Blog](https://fake-unfetched-site.example/post) and https://never-fetched.example/data.',
      '',
      'Sources:',
      '- https://fake-unfetched-site.example/post',
    ].join('\n');

    const verified = enforceFetchedCitations(raw, MOCK_FETCHED);

    expect(verified.citations).toHaveLength(2);
    expect(verified.citations[0].url).toBe('https://arxiv.org/abs/2210.03629');
    expect(verified.citations[1].url).toBe(
      'https://developer.mozilla.org/en-US/docs/Web/API/Server-sent_events'
    );
    expect(verified.audit.removedUnfetchedUrls).toEqual([
      'https://fake-unfetched-site.example/post',
      'https://never-fetched.example/data',
    ]);
    expect(verified.sanitizedAnswer).not.toContain('fake-unfetched-site.example');
    expect(verified.sanitizedAnswer).not.toContain('never-fetched.example');
    expect(verified.sanitizedAnswer).toContain('[1]');
    expect(verified.sanitizedAnswer).toContain('[2]');
  });

  it('remaps sparse citation numbers densely and removes out-of-range indices', () => {
    const raw = 'MDN describes EventSource reconnection [2], while [9] does not exist.';
    const verified = enforceFetchedCitations(raw, MOCK_FETCHED);

    expect(verified.citations).toHaveLength(1);
    expect(verified.citations[0].index).toBe(1);
    expect(verified.citations[0].domain).toBe('developer.mozilla.org');
    expect(verified.sanitizedAnswer).toContain('[1]');
    expect(verified.sanitizedAnswer).not.toContain('[9]');
  });
});
