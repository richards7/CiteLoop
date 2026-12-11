import type { GenerateContentResponse } from '@google/genai';
import { describe, expect, it } from 'vitest';
import type { FetchedPageRecord, ResearchSSEEvent } from '../src/shared/types.ts';
import {
  clampMaxSteps,
  runCustomReActLoop,
  type LLMInvoker,
  type ToolExecutor,
} from '../src/server/agent/reactLoop.ts';
import { runStateGraphAgent } from '../src/server/agent/stateGraph.ts';

function mockGeminiResponse(options: {
  text?: string;
  functionCalls?: Array<{ id: string; name: string; args: Record<string, unknown> }>;
  promptTokens?: number;
  outputTokens?: number;
}): GenerateContentResponse {
  const parts: Array<Record<string, unknown>> = [];
  if (options.text) parts.push({ text: options.text });
  for (const fc of options.functionCalls ?? []) {
    parts.push({ functionCall: fc });
  }
  const promptTokenCount = options.promptTokens ?? 250;
  const candidatesTokenCount = options.outputTokens ?? 120;

  return {
    text: options.text ?? '',
    functionCalls: options.functionCalls,
    candidates: [
      {
        content: {
          role: 'model',
          parts,
        },
      },
    ],
    usageMetadata: {
      promptTokenCount,
      candidatesTokenCount,
      totalTokenCount: promptTokenCount + candidatesTokenCount,
    },
  } as unknown as GenerateContentResponse;
}

const SAMPLE_PAGE: FetchedPageRecord = {
  url: 'https://example.org/react-paper',
  finalUrl: 'https://example.org/react-paper',
  title: 'ReAct Paper Summary',
  domain: 'example.org',
  excerpt: 'ReAct combines reasoning traces with external actions.',
  contentLength: 1800,
  truncated: false,
  fetchedAt: '2026-12-11T00:00:00.000Z',
  cached: false,
};

describe('Custom ReAct Loop & Safeguards', () => {
  it('clamps maxSteps strictly to 8', () => {
    expect(clampMaxSteps(15)).toBe(8);
    expect(clampMaxSteps(0)).toBe(1);
    expect(clampMaxSteps(6)).toBe(6);
  });

  it('executes parallel tool calls, recovers from a tool error, and cites only fetched URLs', async () => {
    const events: ResearchSSEEvent[] = [];
    let turn = 0;

    const llmInvoker: LLMInvoker = async () => {
      turn += 1;
      if (turn === 1) {
        return mockGeminiResponse({
          text: 'Searching and checking math in parallel.',
          functionCalls: [
            { id: 'c1', name: 'web_search', args: { query: 'ReAct agent loop' } },
            { id: 'c2', name: 'calculator', args: { expression: '10 / 0' } },
          ],
        });
      }
      if (turn === 2) {
        return mockGeminiResponse({
          text: 'Fetching the primary source and fixing the calculation.',
          functionCalls: [
            { id: 'c3', name: 'fetch_page', args: { url: 'https://example.org/react-paper' } },
            { id: 'c4', name: 'calculator', args: { expression: '10 / 2' } },
          ],
        });
      }
      return mockGeminiResponse({
        text: 'ReAct merges reasoning and tool actions [1], with result 5. Unfetched: https://hallucinated.example/nope',
      });
    };

    const toolExecutor: ToolExecutor = async (name, args) => {
      if (name === 'web_search') {
        return {
          name: 'web_search',
          status: 'success',
          summary: 'Found 1 result',
          cached: false,
          durationMs: 12,
          llmResponse: { results: [{ title: SAMPLE_PAGE.title, url: SAMPLE_PAGE.url }] },
          rawPreview: SAMPLE_PAGE.url,
        };
      }
      if (name === 'calculator' && args?.expression === '10 / 0') {
        return {
          name: 'calculator',
          status: 'error',
          summary: 'Tool error: Division by zero',
          error: 'Division by zero',
          cached: false,
          durationMs: 1,
          llmResponse: { error: 'Division by zero', recoverable: true },
          rawPreview: 'Division by zero',
        };
      }
      if (name === 'calculator') {
        return {
          name: 'calculator',
          status: 'success',
          summary: '10 / 2 = 5',
          cached: false,
          durationMs: 1,
          llmResponse: { result: 5, formatted: '5' },
          rawPreview: '5',
        };
      }
      return {
        name: 'fetch_page',
        status: 'success',
        summary: 'Read ReAct Paper Summary',
        cached: false,
        durationMs: 25,
        llmResponse: { url: SAMPLE_PAGE.url, content: SAMPLE_PAGE.excerpt },
        rawPreview: SAMPLE_PAGE.excerpt,
        fetchedPage: SAMPLE_PAGE,
      };
    };

    const final = await runCustomReActLoop({
      question: 'Explain ReAct and verify 10 / 2',
      maxSteps: 8,
      tokenBudget: 24_000,
      emit: (e) => events.push(e),
      llmInvoker,
      toolExecutor,
    });

    expect(final.stepsUsed).toBe(3);
    expect(final.stopReason).toBe('completed');
    expect(final.citations).toHaveLength(1);
    expect(final.citations[0].url).toBe('https://example.org/react-paper');
    expect(final.citationAudit.removedUnfetchedUrls).toContain('https://hallucinated.example/nope');
    expect(events.some((e) => e.type === 'tool_call' && e.parallelCount === 2)).toBe(true);
    expect(events.some((e) => e.type === 'tool_result' && e.status === 'error')).toBe(true);
  });

  it('enforces the step limit safeguard and runs tool-free final synthesis', async () => {
    const events: ResearchSSEEvent[] = [];
    let calls = 0;

    const llmInvoker: LLMInvoker = async (params) => {
      calls += 1;
      const hasTools = Boolean(params.config?.tools?.length);
      if (!hasTools) {
        return mockGeminiResponse({
          text: 'Synthesized final answer after step limit [1].',
        });
      }
      return mockGeminiResponse({
        text: `Step ${calls} fetching page`,
        functionCalls: [
          { id: `f-${calls}`, name: 'fetch_page', args: { url: SAMPLE_PAGE.url } },
        ],
      });
    };

    const toolExecutor: ToolExecutor = async () => ({
      name: 'fetch_page',
      status: 'success',
      summary: 'Read page',
      cached: false,
      durationMs: 5,
      llmResponse: { url: SAMPLE_PAGE.url, content: SAMPLE_PAGE.excerpt },
      rawPreview: SAMPLE_PAGE.excerpt,
      fetchedPage: SAMPLE_PAGE,
    });

    const final = await runCustomReActLoop({
      question: 'Test step limit',
      maxSteps: 2,
      tokenBudget: 24_000,
      emit: (e) => events.push(e),
      llmInvoker,
      toolExecutor,
    });

    expect(final.stepsUsed).toBe(2);
    expect(final.stepLimitReached).toBe(true);
    expect(final.stopReason).toBe('step_limit');
    expect(events.some((e) => e.type === 'safeguard_triggered' && e.reason === 'step_limit')).toBe(true);
    expect(final.citations).toHaveLength(1);
  });

  it('enforces the token budget safeguard cleanly', async () => {
    const events: ResearchSSEEvent[] = [];

    const llmInvoker: LLMInvoker = async (params) => {
      const hasTools = Boolean(params.config?.tools?.length);
      if (!hasTools) {
        return mockGeminiResponse({
          text: 'Synthesized after token budget safeguard.',
          promptTokens: 100,
          outputTokens: 50,
        });
      }
      return mockGeminiResponse({
        text: 'Heavy step exceeding budget',
        functionCalls: [{ id: 't1', name: 'web_search', args: { query: 'budget test' } }],
        promptTokens: 1800,
        outputTokens: 500,
      });
    };

    const final = await runCustomReActLoop({
      question: 'Test token budget',
      maxSteps: 8,
      tokenBudget: 2000,
      emit: (e) => events.push(e),
      llmInvoker,
    });

    expect(final.stopReason).toBe('token_budget');
    expect(final.tokenUsage.budgetExceeded).toBe(true);
    expect(events.some((e) => e.type === 'safeguard_triggered' && e.reason === 'token_budget')).toBe(true);
  });
});

describe('State-Graph Engine (LangGraph Pattern)', () => {
  it('transitions agent_node -> tools_node -> agent_node and enforces citations', async () => {
    const events: ResearchSSEEvent[] = [];
    let turn = 0;

    const llmInvoker: LLMInvoker = async () => {
      turn += 1;
      if (turn === 1) {
        return mockGeminiResponse({
          text: 'Fetching source via state graph.',
          functionCalls: [{ id: 'g1', name: 'fetch_page', args: { url: SAMPLE_PAGE.url } }],
        });
      }
      return mockGeminiResponse({
        text: 'StateGraph verified summary [1].',
      });
    };

    const toolExecutor: ToolExecutor = async () => ({
      name: 'fetch_page',
      status: 'success',
      summary: 'Read ReAct Paper Summary',
      cached: false,
      durationMs: 10,
      llmResponse: { url: SAMPLE_PAGE.url, content: SAMPLE_PAGE.excerpt },
      rawPreview: SAMPLE_PAGE.excerpt,
      fetchedPage: SAMPLE_PAGE,
    });

    const final = await runStateGraphAgent({
      question: 'Run state graph test',
      maxSteps: 8,
      tokenBudget: 24_000,
      emit: (e) => events.push(e),
      llmInvoker,
      toolExecutor,
    });

    expect(final.engine).toBe('state-graph');
    expect(final.stepsUsed).toBe(2);
    expect(final.citations).toHaveLength(1);
    expect(events.some((e) => e.type === 'step_started' && e.nodeName === 'agent_node')).toBe(true);
    expect(events.some((e) => e.type === 'step_completed' && e.nodeName === 'tools_node')).toBe(true);
  });
});
