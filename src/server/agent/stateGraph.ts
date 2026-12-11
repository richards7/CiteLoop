import crypto from 'node:crypto';
import { ThinkingLevel, type Content, type FunctionCall, type Part } from '@google/genai';
import type {
  AcademicPaperRecord,
  FetchedPageRecord,
  FinalAnswerPayload,
  ToolName,
} from '../../shared/types.ts';
import { dispatchToolCall, RESEARCH_TOOL_DECLARATIONS } from '../tools/index.ts';
import { enforceFetchedCitations } from './citations.ts';
import { DEFAULT_GEMINI_MODEL, generateContentWithRetry } from './geminiClient.ts';
import { buildResearchSystemInstruction, buildSynthesisFallbackPrompt } from './prompt.ts';
import {
  clampMaxSteps,
  clampTokenBudget,
  extractUsageTokens,
  extractVisibleThought,
  mergeUniqueAcademicPapers,
  recordUniqueFetchedPage,
  runCustomReActLoop,
  type AgentRunOptions,
  type LLMInvoker,
  type ToolExecutor,
} from './reactLoop.ts';

/**
 * Lightweight, zero-dependency LangGraph-style StateGraph runtime
 * implementing Optional Extension #3 for live side-by-side comparison
 * against the imperative Custom ReAct Loop.
 *
 * Graph topology:
 *   START -> agent_node
 *   agent_node --(has tool calls & within limits)--> tools_node
 *   agent_node --(safeguard triggered)--> finalize_node
 *   agent_node --(final text ready)--> END
 *   tools_node --(within limits)--> agent_node
 *   tools_node --(step limit reached)--> finalize_node
 *   finalize_node -> END
 */

export const GRAPH_START = '__start__';
export const GRAPH_END = '__end__';

type NodeHandler<S> = (state: S) => Promise<Partial<S>>;
type EdgeRouter<S> = (state: S) => string;

export class StateGraph<S extends Record<string, unknown>> {
  private readonly nodes = new Map<string, NodeHandler<S>>();
  private readonly directEdges = new Map<string, string>();
  private readonly conditionalEdges = new Map<string, EdgeRouter<S>>();

  addNode(name: string, handler: NodeHandler<S>): this {
    this.nodes.set(name, handler);
    return this;
  }

  addEdge(from: string, to: string): this {
    this.directEdges.set(from, to);
    return this;
  }

  addConditionalEdges(from: string, router: EdgeRouter<S>): this {
    this.conditionalEdges.set(from, router);
    return this;
  }

  compile() {
    return {
      invoke: async (initialState: S, maxTransitions = 32): Promise<S> => {
        let state: S = { ...initialState };
        let currentNode = this.directEdges.get(GRAPH_START) ?? GRAPH_END;
        let transitions = 0;

        while (currentNode !== GRAPH_END) {
          transitions += 1;
          if (transitions > maxTransitions) {
            throw new Error(`StateGraph exceeded maximum transition guard (${maxTransitions})`);
          }
          const handler = this.nodes.get(currentNode);
          if (!handler) {
            throw new Error(`StateGraph node "${currentNode}" is not registered`);
          }
          const patch = await handler(state);
          state = { ...state, ...patch };

          const router = this.conditionalEdges.get(currentNode);
          if (router) {
            currentNode = router(state);
          } else {
            currentNode = this.directEdges.get(currentNode) ?? GRAPH_END;
          }
        }

        return state;
      },
    };
  }
}

interface ResearchGraphState extends Record<string, unknown> {
  question: string;
  contents: Content[];
  fetchedPages: FetchedPageRecord[];
  discoveredPapers: AcademicPaperRecord[];
  pendingToolCalls: FunctionCall[];
  stepsUsed: number;
  maxSteps: number;
  tokenBudget: number;
  totalPromptTokens: number;
  totalOutputTokens: number;
  totalTokens: number;
  cacheHits: number;
  finalRawText: string;
  stopReason: FinalAnswerPayload['stopReason'];
  lastStepPromptTokens: number;
  lastStepOutputTokens: number;
}

export async function runStateGraphAgent(
  options: AgentRunOptions
): Promise<FinalAnswerPayload> {
  if (options.demoMode) {
    // Reuse deterministic offline demo with state-graph node annotations
    const maxSteps = clampMaxSteps(options.maxSteps);
    const tokenBudget = clampTokenBudget(options.tokenBudget);
    const result = await runCustomReActLoop({
      ...options,
      engine: 'state-graph',
      maxSteps,
      tokenBudget,
      demoMode: true,
    });
    return { ...result, engine: 'state-graph' };
  }

  const maxSteps = clampMaxSteps(options.maxSteps);
  const tokenBudget = clampTokenBudget(options.tokenBudget);
  const model = options.model || DEFAULT_GEMINI_MODEL;
  const llmInvoke: LLMInvoker = options.llmInvoker ?? generateContentWithRetry;
  const execTool: ToolExecutor = options.toolExecutor ?? dispatchToolCall;
  const { question, emit, signal } = options;

  const runId = crypto.randomUUID();
  const startedMs = Date.now();

  emit({
    type: 'run_started',
    runId,
    question,
    engine: 'state-graph',
    model,
    maxSteps,
    tokenBudget,
    demoMode: false,
    startedAt: new Date().toISOString(),
  });

  const graph = new StateGraph<ResearchGraphState>();

  // Node 1: agent_node — calls Gemini with tools and updates reasoning state
  graph.addNode('agent_node', async (state) => {
    if (signal?.aborted) {
      throw new Error('Research run was cancelled by the user.');
    }

    const stepNumber = state.stepsUsed + 1;
    emit({
      type: 'step_started',
      stepNumber,
      nodeName: 'agent_node',
      startedAt: new Date().toISOString(),
    });

    const systemInstruction = buildResearchSystemInstruction(
      state.fetchedPages,
      state.maxSteps,
      options.publication,
      state.discoveredPapers
    );

    const response = await llmInvoke({
      model,
      contents: state.contents,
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
    const visibleText =
      extractVisibleThought(candidateContent?.parts) || (response.text ?? '').trim();

    const usage = extractUsageTokens(
      response,
      JSON.stringify(state.contents),
      visibleText + JSON.stringify(functionCalls)
    );

    const nextContents = candidateContent
      ? [...state.contents, candidateContent]
      : [...state.contents];

    const totalPromptTokens = state.totalPromptTokens + usage.promptTokens;
    const totalOutputTokens = state.totalOutputTokens + usage.outputTokens;
    const totalTokens = state.totalTokens + usage.totalTokens;

    if (functionCalls.length === 0) {
      emit({
        type: 'thought',
        stepNumber,
        nodeName: 'agent_node',
        thought: 'Graph reached terminal synthesis state with verified sources.',
      });
      emit({
        type: 'step_completed',
        stepNumber,
        nodeName: 'agent_node',
        promptTokens: usage.promptTokens,
        outputTokens: usage.outputTokens,
        totalTokens,
        tokenBudget: state.tokenBudget,
        completedAt: new Date().toISOString(),
      });

      return {
        contents: nextContents,
        pendingToolCalls: [],
        stepsUsed: stepNumber,
        totalPromptTokens,
        totalOutputTokens,
        totalTokens,
        lastStepPromptTokens: usage.promptTokens,
        lastStepOutputTokens: usage.outputTokens,
        finalRawText: visibleText || 'No answer text was generated by the model.',
        stopReason: 'completed',
      };
    }

    emit({
      type: 'thought',
      stepNumber,
      nodeName: 'agent_node',
      thought:
        visibleText ||
        `Routing to tools_node for ${functionCalls.map((fc) => fc.name).join(', ')}.`,
    });

    if (totalTokens >= state.tokenBudget) {
      emit({
        type: 'step_completed',
        stepNumber,
        nodeName: 'agent_node',
        promptTokens: usage.promptTokens,
        outputTokens: usage.outputTokens,
        totalTokens,
        tokenBudget: state.tokenBudget,
        completedAt: new Date().toISOString(),
      });
      emit({
        type: 'safeguard_triggered',
        reason: 'token_budget',
        message: `Token budget reached (${totalTokens.toLocaleString()} / ${state.tokenBudget.toLocaleString()} tokens). Transitioning to finalize_node.`,
        stepNumber,
        totalTokens,
      });

      return {
        contents: nextContents,
        pendingToolCalls: [],
        stepsUsed: stepNumber,
        totalPromptTokens,
        totalOutputTokens,
        totalTokens,
        lastStepPromptTokens: usage.promptTokens,
        lastStepOutputTokens: usage.outputTokens,
        stopReason: 'token_budget',
      };
    }

    return {
      contents: nextContents,
      pendingToolCalls: functionCalls,
      stepsUsed: stepNumber,
      totalPromptTokens,
      totalOutputTokens,
      totalTokens,
      lastStepPromptTokens: usage.promptTokens,
      lastStepOutputTokens: usage.outputTokens,
    };
  });

  // Node 2: tools_node — executes pending tool calls concurrently and appends FunctionResponse parts
  graph.addNode('tools_node', async (state) => {
    const stepNumber = state.stepsUsed;
    const normalizedCalls = state.pendingToolCalls.map((fc, idx) => ({
      id: fc.id || `graph-step-${stepNumber}-call-${idx + 1}`,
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

    const nextFetched = [...state.fetchedPages];
    const nextPapers = [...state.discoveredPapers];
    let addedCacheHits = 0;

    const outcomes = await Promise.all(
      normalizedCalls.map(async (call) => {
        const result = await execTool(call.rawName, call.args);
        if (result.cached) addedCacheHits += 1;
        if (result.fetchedPage) {
          recordUniqueFetchedPage(nextFetched, result.fetchedPage);
        }
        if (result.papers && result.papers.length > 0) {
          mergeUniqueAcademicPapers(nextPapers, result.papers, nextFetched);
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

    const responseParts: Part[] = outcomes.map(({ call, result }) => ({
      functionResponse: {
        id: call.id,
        name: call.rawName,
        response: result.llmResponse,
      },
    }));

    emit({
      type: 'step_completed',
      stepNumber,
      nodeName: 'tools_node',
      promptTokens: state.lastStepPromptTokens,
      outputTokens: state.lastStepOutputTokens,
      totalTokens: state.totalTokens,
      tokenBudget: state.tokenBudget,
      completedAt: new Date().toISOString(),
    });

    let stopReason = state.stopReason;
    if (stepNumber >= state.maxSteps) {
      stopReason = 'step_limit';
      emit({
        type: 'safeguard_triggered',
        reason: 'step_limit',
        message: `Maximum step limit reached (${state.maxSteps} steps). Transitioning to finalize_node.`,
        stepNumber,
        totalTokens: state.totalTokens,
      });
    }

    return {
      contents: [...state.contents, { role: 'user', parts: responseParts }],
      fetchedPages: nextFetched,
      discoveredPapers: nextPapers,
      pendingToolCalls: [],
      cacheHits: state.cacheHits + addedCacheHits,
      stopReason,
    };
  });

  // Node 3: finalize_node — synthesizes a tool-free final answer when a safeguard fired
  graph.addNode('finalize_node', async (state) => {
    const fallbackReason: 'step_limit' | 'token_budget' =
      state.stopReason === 'token_budget' ? 'token_budget' : 'step_limit';

    const nextContents = [...state.contents];
    if (nextContents[nextContents.length - 1]?.role === 'model') {
      nextContents.pop();
    }
    const synthesisPrompt = buildSynthesisFallbackPrompt(
      fallbackReason,
      state.fetchedPages
    );
    nextContents.push({ role: 'user', parts: [{ text: synthesisPrompt }] });

    const synthResponse = await llmInvoke({
      model,
      contents: nextContents,
      config: {
        systemInstruction: buildResearchSystemInstruction(
          state.fetchedPages,
          state.maxSteps,
          options.publication,
          state.discoveredPapers
        ),
        thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      },
    });

    const finalText =
      (synthResponse.text ?? '').trim() ||
      'Unable to synthesize a final response after reaching the safeguard limit.';

    const usage = extractUsageTokens(synthResponse, synthesisPrompt, finalText);

    return {
      finalRawText: finalText,
      totalPromptTokens: state.totalPromptTokens + usage.promptTokens,
      totalOutputTokens: state.totalOutputTokens + usage.outputTokens,
      totalTokens: state.totalTokens + usage.totalTokens,
    };
  });

  // Wire graph edges
  graph.addEdge(GRAPH_START, 'agent_node');
  graph.addConditionalEdges('agent_node', (state) => {
    if (state.stopReason === 'token_budget') return 'finalize_node';
    if (state.pendingToolCalls.length > 0) return 'tools_node';
    return GRAPH_END;
  });
  graph.addConditionalEdges('tools_node', (state) => {
    if (state.stopReason === 'step_limit' || state.stepsUsed >= state.maxSteps) {
      return 'finalize_node';
    }
    return 'agent_node';
  });
  graph.addEdge('finalize_node', GRAPH_END);

  const compiled = graph.compile();
  const finalState = await compiled.invoke({
    question,
    contents: [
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
    ],
    fetchedPages: [],
    discoveredPapers: [],
    pendingToolCalls: [],
    stepsUsed: 0,
    maxSteps,
    tokenBudget,
    totalPromptTokens: 0,
    totalOutputTokens: 0,
    totalTokens: 0,
    cacheHits: 0,
    finalRawText: '',
    stopReason: 'completed',
    lastStepPromptTokens: 0,
    lastStepOutputTokens: 0,
  });

  const verified = enforceFetchedCitations(
    finalState.finalRawText,
    finalState.fetchedPages
  );

  const payload: FinalAnswerPayload = {
    answer: verified.sanitizedAnswer,
    citations: verified.citations,
    citationAudit: verified.audit,
    fetchedPages: finalState.fetchedPages,
    papers: finalState.discoveredPapers,
    publicationFilter: options.publication,
    stepsUsed: finalState.stepsUsed,
    maxSteps,
    stepLimitReached: finalState.stopReason === 'step_limit',
    tokenUsage: {
      promptTokens: finalState.totalPromptTokens,
      outputTokens: finalState.totalOutputTokens,
      totalTokens: finalState.totalTokens,
      budget: tokenBudget,
      budgetExceeded: finalState.stopReason === 'token_budget',
    },
    engine: 'state-graph',
    model,
    demoMode: false,
    cacheHits: finalState.cacheHits,
    durationMs: Date.now() - startedMs,
    stopReason: finalState.stopReason,
  };

  emit({ type: 'final_answer', payload });
  return payload;
}
