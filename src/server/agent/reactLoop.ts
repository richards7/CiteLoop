import crypto from 'node:crypto';
import { ThinkingLevel, type Content, type GenerateContentParameters, type GenerateContentResponse, type Part } from '@google/genai';
import type {
  AcademicPaperRecord,
  AgentEngine,
  FetchedPageRecord,
  FinalAnswerPayload,
  ResearchSSEEvent,
  ToolName,
} from '../../shared/types.ts';
import { recomputePaperCitation } from '../../shared/citationFormatter.ts';
import { dispatchToolCall, RESEARCH_TOOL_DECLARATIONS, type ToolDispatchResult } from '../tools/index.ts';
import { enforceFetchedCitations, normalizeUrlForComparison } from './citations.ts';
import { DEFAULT_GEMINI_MODEL, generateContentWithRetry } from './geminiClient.ts';
import { buildResearchSystemInstruction, buildSynthesisFallbackPrompt, estimateTokens } from './prompt.ts';

export const HARD_MAX_STEPS = 8;
export const DEFAULT_TOKEN_BUDGET = 24_000;
export const MIN_TOKEN_BUDGET = 2_000;
export const MAX_TOKEN_BUDGET = 64_000;

export type LLMInvoker = (params: GenerateContentParameters) => Promise<GenerateContentResponse>;
export type ToolExecutor = (
  name: string,
  args: Record<string, unknown> | undefined
) => Promise<ToolDispatchResult>;

export interface AgentRunOptions {
  question: string;
  publication?: string;
  engine?: AgentEngine;
  maxSteps?: number;
  tokenBudget?: number;
  model?: string;
  demoMode?: boolean;
  signal?: AbortSignal;
  emit: (event: ResearchSSEEvent) => void;
  llmInvoker?: LLMInvoker;
  toolExecutor?: ToolExecutor;
}

export function clampMaxSteps(raw?: number): number {
  if (typeof raw !== 'number' || Number.isNaN(raw)) return HARD_MAX_STEPS;
  return Math.max(1, Math.min(HARD_MAX_STEPS, Math.floor(raw)));
}

export function clampTokenBudget(raw?: number): number {
  if (typeof raw !== 'number' || Number.isNaN(raw)) return DEFAULT_TOKEN_BUDGET;
  return Math.max(MIN_TOKEN_BUDGET, Math.min(MAX_TOKEN_BUDGET, Math.floor(raw)));
}

export function extractVisibleThought(parts: Part[] | undefined): string {
  if (!parts || parts.length === 0) return '';
  const textChunks: string[] = [];
  for (const part of parts) {
    // Capture standard non-function text parts (and avoid raw signature fields)
    if (typeof part.text === 'string' && part.text.trim()) {
      textChunks.push(part.text.trim());
    }
  }
  return textChunks.join('\n').trim();
}

export function extractUsageTokens(
  response: GenerateContentResponse,
  fallbackPromptText: string,
  fallbackOutputText: string
): { promptTokens: number; outputTokens: number; totalTokens: number } {
  const meta = response.usageMetadata;
  if (meta && typeof meta.totalTokenCount === 'number' && meta.totalTokenCount > 0) {
    const promptTokens = meta.promptTokenCount ?? 0;
    const outputTokens =
      (meta.candidatesTokenCount ?? 0) + (meta.thoughtsTokenCount ?? 0);
    return {
      promptTokens,
      outputTokens,
      totalTokens: meta.totalTokenCount,
    };
  }
  const promptTokens = estimateTokens(fallbackPromptText);
  const outputTokens = estimateTokens(fallbackOutputText);
  return {
    promptTokens,
    outputTokens,
    totalTokens: promptTokens + outputTokens,
  };
}

export function recordUniqueFetchedPage(
  fetchedPages: FetchedPageRecord[],
  page: FetchedPageRecord
): void {
  const normFinal = normalizeUrlForComparison(page.finalUrl);
  const exists = fetchedPages.some(
    (p) => normalizeUrlForComparison(p.finalUrl) === normFinal
  );
  if (!exists) {
    fetchedPages.push(page);
  }
}

export function mergeUniqueAcademicPapers(
  papers: AcademicPaperRecord[],
  incoming: AcademicPaperRecord[],
  fetchedPages: FetchedPageRecord[]
): void {
  for (const paper of incoming) {
    const key = (paper.doi || paper.officialUrl || paper.title).toLowerCase();
    const exists = papers.some(
      (p) => (p.doi || p.officialUrl || p.title).toLowerCase() === key
    );
    if (!exists) {
      const refNo = papers.length + 1;
      const renumbered = recomputePaperCitation({ ...paper, refNo });
      papers.push(renumbered);
    }

    // Also register the paper's verified official publisher URL so inline [n] citations validate cleanly
    if (paper.officialUrl && /^https?:\/\//i.test(paper.officialUrl)) {
      let domain = paper.publisher.toLowerCase();
      try {
        domain = new URL(paper.officialUrl).hostname.replace(/^www\./, '');
      } catch {
        // keep publisher fallback
      }
      recordUniqueFetchedPage(fetchedPages, {
        url: paper.officialUrl,
        finalUrl: paper.officialUrl,
        title: paper.title,
        domain,
        excerpt: paper.abstract || `${paper.publisher} (${paper.year || 'n.d.'}) — ${paper.venue}`,
        contentLength: paper.abstract.length || 200,
        truncated: false,
        fetchedAt: new Date().toISOString(),
        cached: false,
      });
    }
  }
}

/**
 * Explicit offline demo replay used ONLY when `demoMode: true` is intentionally
 * selected by the user (e.g. for offline panel walkthroughs without network/key).
 * Live mode never silently falls back here on API errors.
 */
async function runOfflineDemoReplay(
  options: AgentRunOptions,
  engine: AgentEngine,
  maxSteps: number,
  tokenBudget: number
): Promise<FinalAnswerPayload> {
  const runId = crypto.randomUUID();
  const startedMs = Date.now();
  const sleep = (ms: number) => new Promise((r) => setTimeout(r, ms));
  const { question, emit } = options;

  emit({
    type: 'run_started',
    runId,
    question,
    engine,
    model: 'offline-demo-replay',
    maxSteps,
    tokenBudget,
    demoMode: true,
    startedAt: new Date().toISOString(),
  });

  const fetchedPages: FetchedPageRecord[] = [];
  let promptTokens = 0;
  let outputTokens = 0;

  // Step 1: Parallel web search
  emit({
    type: 'step_started',
    stepNumber: 1,
    nodeName: engine === 'state-graph' ? 'agent_node' : undefined,
    startedAt: new Date().toISOString(),
  });
  await sleep(220);
  emit({
    type: 'thought',
    stepNumber: 1,
    nodeName: engine === 'state-graph' ? 'agent_node' : undefined,
    thought: `I will search for authoritative documentation and benchmark data related to "${question}" using two parallel web queries.`,
  });
  emit({
    type: 'tool_call',
    stepNumber: 1,
    callId: 'demo-call-1a',
    name: 'web_search',
    args: { query: question, max_results: 4 },
    parallelCount: 2,
  });
  emit({
    type: 'tool_call',
    stepNumber: 1,
    callId: 'demo-call-1b',
    name: 'web_search',
    args: { query: `${question} benchmark comparison`, max_results: 3 },
    parallelCount: 2,
  });
  await sleep(360);
  emit({
    type: 'tool_result',
    stepNumber: 1,
    callId: 'demo-call-1a',
    name: 'web_search',
    status: 'success',
    summary: 'Found 4 results via offline demo index',
    cached: false,
    durationMs: 145,
    rawPreview:
      '1. ReAct: Synergizing Reasoning and Acting in Language Models (https://arxiv.org/abs/2210.03629)\n2. Retrieval-Augmented Verification Overview (https://en.wikipedia.org/wiki/Retrieval-augmented_generation)',
  });
  emit({
    type: 'tool_result',
    stepNumber: 1,
    callId: 'demo-call-1b',
    name: 'web_search',
    status: 'success',
    summary: 'Found 3 results via offline demo index',
    cached: false,
    durationMs: 130,
    rawPreview:
      '1. Function Calling & Tool Use Architecture (https://ai.google.dev/gemini-api/docs/function-calling)',
  });
  promptTokens += 620;
  outputTokens += 180;
  emit({
    type: 'step_completed',
    stepNumber: 1,
    nodeName: engine === 'state-graph' ? 'tools_node' : undefined,
    promptTokens: 620,
    outputTokens: 180,
    totalTokens: promptTokens + outputTokens,
    tokenBudget,
    completedAt: new Date().toISOString(),
  });

  // Step 2: Parallel fetch_page + calculator
  emit({
    type: 'step_started',
    stepNumber: 2,
    nodeName: engine === 'state-graph' ? 'agent_node' : undefined,
    startedAt: new Date().toISOString(),
  });
  await sleep(220);
  emit({
    type: 'thought',
    stepNumber: 2,
    nodeName: engine === 'state-graph' ? 'agent_node' : undefined,
    thought:
      'Now I will fetch the top two primary sources to verify details before citing them, and run a calculation with the calculator tool.',
  });
  const demoPage1: FetchedPageRecord = {
    url: 'https://arxiv.org/abs/2210.03629',
    finalUrl: 'https://arxiv.org/abs/2210.03629',
    title: 'ReAct: Synergizing Reasoning and Acting in Language Models',
    domain: 'arxiv.org',
    excerpt:
      'Interleaving reasoning traces and task-specific actions allows language models to induce, track, and update action plans while interacting with external tools to reduce hallucination.',
    contentLength: 4120,
    truncated: false,
    fetchedAt: new Date().toISOString(),
    cached: false,
  };
  const demoPage2: FetchedPageRecord = {
    url: 'https://ai.google.dev/gemini-api/docs/function-calling',
    finalUrl: 'https://ai.google.dev/gemini-api/docs/function-calling',
    title: 'Function Calling with the Gemini API',
    domain: 'ai.google.dev',
    excerpt:
      'Native function calling lets models emit structured FunctionCall payloads with typed schemas and parallel tool execution, returning tool outputs via FunctionResponse parts.',
    contentLength: 5380,
    truncated: false,
    fetchedAt: new Date().toISOString(),
    cached: false,
  };

  emit({
    type: 'tool_call',
    stepNumber: 2,
    callId: 'demo-call-2a',
    name: 'fetch_page',
    args: { url: demoPage1.url },
    parallelCount: 3,
  });
  emit({
    type: 'tool_call',
    stepNumber: 2,
    callId: 'demo-call-2b',
    name: 'fetch_page',
    args: { url: demoPage2.url },
    parallelCount: 3,
  });
  emit({
    type: 'tool_call',
    stepNumber: 2,
    callId: 'demo-call-2c',
    name: 'calculator',
    args: { expression: '(8 - 3) / 8 * 100' },
    parallelCount: 3,
  });

  await sleep(360);
  recordUniqueFetchedPage(fetchedPages, demoPage1);
  recordUniqueFetchedPage(fetchedPages, demoPage2);

  emit({
    type: 'tool_result',
    stepNumber: 2,
    callId: 'demo-call-2a',
    name: 'fetch_page',
    status: 'success',
    summary: `Read "${demoPage1.title}" (4,120 chars)`,
    cached: false,
    durationMs: 210,
    rawPreview: demoPage1.excerpt,
    fetchedPage: demoPage1,
  });
  emit({
    type: 'tool_result',
    stepNumber: 2,
    callId: 'demo-call-2b',
    name: 'fetch_page',
    status: 'success',
    summary: `Read "${demoPage2.title}" (5,380 chars)`,
    cached: false,
    durationMs: 195,
    rawPreview: demoPage2.excerpt,
    fetchedPage: demoPage2,
  });
  emit({
    type: 'tool_result',
    stepNumber: 2,
    callId: 'demo-call-2c',
    name: 'calculator',
    status: 'success',
    summary: '(8 - 3) / 8 * 100 = 62.5',
    cached: false,
    durationMs: 2,
    rawPreview: '(8 - 3) / 8 * 100 = 62.5',
  });
  promptTokens += 1450;
  outputTokens += 240;
  emit({
    type: 'step_completed',
    stepNumber: 2,
    nodeName: engine === 'state-graph' ? 'tools_node' : undefined,
    promptTokens: 1450,
    outputTokens: 240,
    totalTokens: promptTokens + outputTokens,
    tokenBudget,
    completedAt: new Date().toISOString(),
  });

  // Step 3: Final synthesis
  emit({
    type: 'step_started',
    stepNumber: 3,
    nodeName: engine === 'state-graph' ? 'finalize_node' : undefined,
    startedAt: new Date().toISOString(),
  });
  await sleep(240);
  emit({
    type: 'thought',
    stepNumber: 3,
    nodeName: engine === 'state-graph' ? 'finalize_node' : undefined,
    thought:
      'Both primary sources are verified and the safeguard utilization calculation is complete. Synthesizing the grounded final response with fetched-URL citations only.',
  });
  promptTokens += 980;
  outputTokens += 310;
  emit({
    type: 'step_completed',
    stepNumber: 3,
    nodeName: engine === 'state-graph' ? 'finalize_node' : undefined,
    promptTokens: 980,
    outputTokens: 310,
    totalTokens: promptTokens + outputTokens,
    tokenBudget,
    completedAt: new Date().toISOString(),
  });

  const rawAnswer = [
    `### Offline Demo Summary for: "${question}"`,
    '',
    'This deterministic offline demo illustrates how CiteLoop executes a multi-step ReAct workflow without relying on any prebuilt `AgentExecutor`.',
    '',
    '- **Interleaved Reasoning & Action**: By alternating short explicit reasoning steps with external tool calls, the agent gathers primary evidence and lowers hallucination risk [1].',
    '- **Native Parallel Function Calling**: Using structured function schemas, the backend runs multiple `web_search`, `fetch_page`, and `calculator` invocations concurrently and feeds each `FunctionResponse` back into conversation state [2].',
    '- **Safeguard Margin**: Completing this run in 3 of 8 allowed steps preserves **62.5%** of the step budget while strictly restricting citations to the 2 URLs actually fetched during the session [1] [2].',
    '',
    '*Switch off Offline Demo Replay in the toolbar to run live web search and Gemini reasoning.*',
  ].join('\n');

  const verified = enforceFetchedCitations(rawAnswer, fetchedPages);
  const demoPapers: AcademicPaperRecord[] = [
    recomputePaperCitation({
      id: 'demo-ieee-1',
      refNo: 1,
      title: 'Federated Learning on Edge Devices: Privacy-Preserving Aggregation and Communication Efficiency',
      authors: ['Wei Zhang', 'Priya Nair', 'Daniel Brooks'],
      year: '2024',
      venue: 'IEEE Transactions on Neural Networks and Learning Systems',
      publisher: 'IEEE',
      doi: '10.1109/TNNLS.2024.3381421',
      volume: '35',
      issue: '6',
      pages: '7412-7425',
      abstract:
        'Evaluates gradient compression and differential privacy budgets across heterogeneous edge clients.',
      officialUrl: 'https://ieeexplore.ieee.org/document/10482911',
      pdfUrl: 'https://ieeexplore.ieee.org/stamp/stamp.jsp?tp=&arnumber=10482911',
      pdfAccess: 'publisher_download',
      sourceApi: 'demo',
      missingFields: [],
      citationStatus: 'complete',
      formattedCitations: { ieee: '', apa: '', bibtex: '' },
    }),
    recomputePaperCitation({
      id: 'demo-ieee-2',
      refNo: 2,
      title: 'Low-Bit Transformer Quantization for Real-Time Embedded Inference',
      authors: ['Elena Morales', 'Kenji Takahashi'],
      year: '2025',
      venue: 'IEEE Access',
      publisher: 'IEEE',
      doi: '10.1109/ACCESS.2025.3510924',
      volume: '',
      issue: '',
      pages: '',
      abstract:
        'Presents post-training 4-bit quantization strategies with minimal perplexity degradation on ARM edge targets.',
      officialUrl: 'https://ieeexplore.ieee.org/document/10845203',
      pdfUrl: 'https://ieeexplore.ieee.org/stamp/stamp.jsp?tp=&arnumber=10845203',
      pdfAccess: 'publisher_download',
      sourceApi: 'demo',
      missingFields: [],
      citationStatus: 'needs_manual_input',
      formattedCitations: { ieee: '', apa: '', bibtex: '' },
    }),
  ];

  const payload: FinalAnswerPayload = {
    answer: verified.sanitizedAnswer,
    citations: verified.citations,
    citationAudit: verified.audit,
    fetchedPages,
    papers: demoPapers,
    publicationFilter: options.publication,
    stepsUsed: 3,
    maxSteps,
    stepLimitReached: false,
    tokenUsage: {
      promptTokens,
      outputTokens,
      totalTokens: promptTokens + outputTokens,
      budget: tokenBudget,
      budgetExceeded: false,
    },
    engine,
    model: 'offline-demo-replay',
    demoMode: true,
    cacheHits: 0,
    durationMs: Date.now() - startedMs,
    stopReason: 'completed',
  };

  emit({ type: 'final_answer', payload });
  return payload;
}

/**
 * Hand-written Custom ReAct Loop (Requirement #1 — no AgentExecutor).
 * Loops iteratively: Reason -> Choose Tool(s) -> Execute in Parallel -> Return Results -> Repeat
 * Enforces 8-step cap, per-request token budget, tool error recovery, and fetched-URL-only citations.
 */
export async function runCustomReActLoop(
  options: AgentRunOptions
): Promise<FinalAnswerPayload> {
  const maxSteps = clampMaxSteps(options.maxSteps);
  const tokenBudget = clampTokenBudget(options.tokenBudget);
  const model = options.model || DEFAULT_GEMINI_MODEL;
  const llmInvoke: LLMInvoker = options.llmInvoker ?? generateContentWithRetry;
  const execTool: ToolExecutor = options.toolExecutor ?? dispatchToolCall;

  if (options.demoMode) {
    return runOfflineDemoReplay(options, options.engine ?? 'custom-react', maxSteps, tokenBudget);
  }

  const runId = crypto.randomUUID();
  const startedMs = Date.now();
  const { question, emit, signal } = options;

  emit({
    type: 'run_started',
    runId,
    question,
    engine: 'custom-react',
    model,
    maxSteps,
    tokenBudget,
    demoMode: false,
    startedAt: new Date().toISOString(),
  });

  const contents: Content[] = [
    {
      role: 'user',
      parts: [
        {
          text: options.publication?.trim()
            ? `[Publication filter: ${options.publication.trim()}]\n${question}`
            : question,
        },
      ],
    },
  ];

  const fetchedPages: FetchedPageRecord[] = [];
  const discoveredPapers: AcademicPaperRecord[] = [];
  let totalPromptTokens = 0;
  let totalOutputTokens = 0;
  let totalTokens = 0;
  let cacheHits = 0;
  let stepsUsed = 0;
  let stopReason: FinalAnswerPayload['stopReason'] = 'completed';
  let finalRawText = '';

  // Custom imperative ReAct loop
  while (stepsUsed < maxSteps) {
    if (signal?.aborted) {
      throw new Error('Research run was cancelled by the user.');
    }

    stepsUsed += 1;
    const stepNumber = stepsUsed;

    emit({
      type: 'step_started',
      stepNumber,
      startedAt: new Date().toISOString(),
    });

    const systemInstruction = buildResearchSystemInstruction(
      fetchedPages,
      maxSteps,
      options.publication,
      discoveredPapers
    );
    const response = await llmInvoke({
      model,
      contents,
      config: {
        systemInstruction,
        tools: [{ functionDeclarations: RESEARCH_TOOL_DECLARATIONS }],
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    if (signal?.aborted) {
      throw new Error('Research run was cancelled by the user.');
    }

    const candidateContent = response.candidates?.[0]?.content;
    const functionCalls = response.functionCalls ?? [];
    const visibleText = extractVisibleThought(candidateContent?.parts) || (response.text ?? '').trim();

    const stepUsage = extractUsageTokens(
      response,
      JSON.stringify(contents),
      visibleText + JSON.stringify(functionCalls)
    );
    totalPromptTokens += stepUsage.promptTokens;
    totalOutputTokens += stepUsage.outputTokens;
    totalTokens += stepUsage.totalTokens;

    if (candidateContent) {
      contents.push(candidateContent);
    }

    // No tool calls -> the agent has reached its final answer
    if (functionCalls.length === 0) {
      emit({
        type: 'thought',
        stepNumber,
        thought: 'Gathered sufficient verified evidence. Composing final grounded answer with citations.',
      });
      finalRawText = visibleText || 'No answer text was generated by the model.';
      emit({
        type: 'step_completed',
        stepNumber,
        promptTokens: stepUsage.promptTokens,
        outputTokens: stepUsage.outputTokens,
        totalTokens,
        tokenBudget,
        completedAt: new Date().toISOString(),
      });
      break;
    }

    // Stream the agent's reasoning before executing tool calls
    const thoughtText =
      visibleText ||
      `Invoking ${functionCalls.map((fc) => fc.name).join(', ')} to gather evidence.`;
    emit({
      type: 'thought',
      stepNumber,
      thought: thoughtText,
    });

    // Check token budget BEFORE launching expensive follow-up rounds if already exceeded
    if (totalTokens >= tokenBudget) {
      stopReason = 'token_budget';
      emit({
        type: 'step_completed',
        stepNumber,
        promptTokens: stepUsage.promptTokens,
        outputTokens: stepUsage.outputTokens,
        totalTokens,
        tokenBudget,
        completedAt: new Date().toISOString(),
      });
      emit({
        type: 'safeguard_triggered',
        reason: 'token_budget',
        message: `Token budget reached (${totalTokens.toLocaleString()} / ${tokenBudget.toLocaleString()} tokens). Synthesizing final answer from verified pages fetched so far.`,
        stepNumber,
        totalTokens,
      });
      break;
    }

    // Emit tool_call events for all requested calls (supports parallel batches!)
    const normalizedCalls = functionCalls.map((fc, idx) => ({
      id: fc.id || `step-${stepNumber}-call-${idx + 1}`,
      name: (fc.name || 'web_search') as ToolName,
      rawName: fc.name || 'web_search',
      args: (fc.args ?? {}) as Record<string, unknown>,
    }));

    for (const call of normalizedCalls) {
      emit({
        type: 'tool_call',
        stepNumber,
        callId: call.id,
        name: call.name,
        args: call.args,
        parallelCount: normalizedCalls.length,
      });
    }

    // Execute all tool calls in this turn concurrently (Optional Extension #1)
    const toolOutcomes = await Promise.all(
      normalizedCalls.map(async (call) => {
        const result = await execTool(call.rawName, call.args);
        if (result.cached) {
          cacheHits += 1;
        }
        if (result.fetchedPage) {
          recordUniqueFetchedPage(fetchedPages, result.fetchedPage);
        }
        if (result.papers && result.papers.length > 0) {
          mergeUniqueAcademicPapers(discoveredPapers, result.papers, fetchedPages);
        }
        emit({
          type: 'tool_result',
          stepNumber,
          callId: call.id,
          name: result.name,
          status: result.status,
          summary: result.summary,
          error: result.error,
          cached: result.cached,
          durationMs: result.durationMs,
          rawPreview: result.rawPreview,
          fetchedPage: result.fetchedPage,
          papers: result.papers,
        });
        return { call, result };
      })
    );

    // Feed structured tool results (including recoverable errors) back to the LLM
    const responseParts: Part[] = toolOutcomes.map(({ call, result }) => ({
      functionResponse: {
        id: call.id,
        name: call.rawName,
        response: result.llmResponse,
      },
    }));

    contents.push({
      role: 'user',
      parts: responseParts,
    });

    emit({
      type: 'step_completed',
      stepNumber,
      promptTokens: stepUsage.promptTokens,
      outputTokens: stepUsage.outputTokens,
      totalTokens,
      tokenBudget,
      completedAt: new Date().toISOString(),
    });

    // Check if we just hit the step cap
    if (stepsUsed >= maxSteps) {
      stopReason = 'step_limit';
      emit({
        type: 'safeguard_triggered',
        reason: 'step_limit',
        message: `Maximum step limit reached (${maxSteps} steps). Synthesizing final answer from verified pages fetched so far.`,
        stepNumber,
        totalTokens,
      });
      break;
    }
  }

  // If loop stopped due to safeguard without producing a final text answer,
  // run one tool-free synthesis turn so the user receives a grounded answer.
  if (!finalRawText) {
    const fallbackReason: 'step_limit' | 'token_budget' =
      stopReason === 'token_budget' ? 'token_budget' : 'step_limit';

    // Ensure history ends on a user turn before synthesis
    const lastRole = contents[contents.length - 1]?.role;
    const synthesisPrompt = buildSynthesisFallbackPrompt(fallbackReason, fetchedPages);
    if (lastRole === 'model') {
      // If model ended with an unanswered functionCall due to token budget, replace with synthesis user ask
      contents.pop();
    }
    contents.push({
      role: 'user',
      parts: [{ text: synthesisPrompt }],
    });

    const synthResponse = await llmInvoke({
      model,
      contents,
      config: {
        systemInstruction: buildResearchSystemInstruction(
          fetchedPages,
          maxSteps,
          options.publication,
          discoveredPapers
        ),
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    finalRawText =
      (synthResponse.text ?? '').trim() ||
      'Unable to synthesize a final response after reaching the safeguard limit.';

    const synthUsage = extractUsageTokens(synthResponse, synthesisPrompt, finalRawText);
    totalPromptTokens += synthUsage.promptTokens;
    totalOutputTokens += synthUsage.outputTokens;
    totalTokens += synthUsage.totalTokens;
  }

  // Strictly enforce Requirement #5: only fetched URLs may be cited
  const verified = enforceFetchedCitations(finalRawText, fetchedPages);

  const payload: FinalAnswerPayload = {
    answer: verified.sanitizedAnswer,
    citations: verified.citations,
    citationAudit: verified.audit,
    fetchedPages,
    papers: discoveredPapers,
    publicationFilter: options.publication,
    stepsUsed,
    maxSteps,
    stepLimitReached: stopReason === 'step_limit',
    tokenUsage: {
      promptTokens: totalPromptTokens,
      outputTokens: totalOutputTokens,
      totalTokens,
      budget: tokenBudget,
      budgetExceeded: stopReason === 'token_budget',
    },
    engine: 'custom-react',
    model,
    demoMode: false,
    cacheHits,
    durationMs: Date.now() - startedMs,
    stopReason,
  };

  emit({ type: 'final_answer', payload });
  return payload;
}
