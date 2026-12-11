import { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Calculator,
  CheckCircle2,
  ChevronDown,
  ChevronRight,
  Globe,
  Loader2,
  Search,
} from 'lucide-react';
import type { AgentEngine, AgentStepTrace, ToolName } from '../shared/types.ts';

interface ExecutionTraceProps {
  steps: AgentStepTrace[];
  isRunning: boolean;
  maxSteps: number;
  tokenBudget: number;
  engine: AgentEngine;
  safeguardNotice?: string;
}

function ToolIcon({ name }: { name: ToolName }) {
  if (name === 'search_academic_papers') {
    return <BookOpen className="h-3.5 w-3.5 text-blue-700" aria-hidden="true" />;
  }
  if (name === 'web_search') return <Search className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />;
  if (name === 'fetch_page') return <Globe className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />;
  return <Calculator className="h-3.5 w-3.5 text-slate-600" aria-hidden="true" />;
}

function formatPrimaryArg(name: ToolName, args: Record<string, unknown>): string {
  if (name === 'search_academic_papers' && typeof args.keywords === 'string') {
    const pub = typeof args.publication === 'string' && args.publication.trim()
      ? ` · ${args.publication.trim()}`
      : ' · All publications';
    return `"${args.keywords}"${pub}`;
  }
  if (name === 'web_search' && typeof args.query === 'string') {
    return `"${args.query}"`;
  }
  if (name === 'fetch_page' && typeof args.url === 'string') {
    return args.url;
  }
  if (name === 'calculator' && typeof args.expression === 'string') {
    return args.expression;
  }
  return JSON.stringify(args);
}

export function ExecutionTrace({
  steps,
  isRunning,
  maxSteps,
  tokenBudget,
  engine,
  safeguardNotice,
}: ExecutionTraceProps) {
  const [expandedCalls, setExpandedCalls] = useState<Record<string, boolean>>({});

  const toggleCall = (callId: string) => {
    setExpandedCalls((prev) => ({ ...prev, [callId]: !prev[callId] }));
  };

  const latestTokens =
    steps.length > 0 ? steps[steps.length - 1].totalTokensAfterStep : 0;
  const budgetPct = Math.min(100, Math.round((latestTokens / tokenBudget) * 100));

  return (
    <section
      aria-label="Live Agent Execution Trace"
      className="flex flex-col rounded-xl border border-slate-200 bg-white"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-2 border-b border-slate-200 px-5 py-3.5">
        <div>
          <h2 className="text-sm font-semibold text-slate-900">
            Execution Trace
          </h2>
          <p className="mt-0.5 text-xs text-slate-500">
            <span>{engine === 'state-graph' ? 'State-Graph Engine' : 'Custom ReAct Loop'}</span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span className="font-mono tabular-nums">
              {steps.length}/{maxSteps} steps
            </span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span className="font-mono tabular-nums">
              {latestTokens.toLocaleString()} / {tokenBudget.toLocaleString()} tokens
            </span>
          </p>
        </div>

        {isRunning && (
          <div className="inline-flex items-center gap-1.5 text-xs font-medium text-blue-700">
            <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            <span>Streaming</span>
          </div>
        )}
      </div>

      {/* Token budget meter */}
      <div className="border-b border-slate-100 bg-slate-50/70 px-5 py-2.5">
        <div className="flex items-center justify-between text-xs text-slate-500">
          <span>Token Budget Utilization</span>
          <span className="font-mono tabular-nums font-medium text-slate-700">
            {budgetPct}%
          </span>
        </div>
        <div className="mt-1.5 h-1.5 w-full overflow-hidden rounded-full bg-slate-200">
          <div
            className={`h-full transition-transform duration-300 origin-left ${
              budgetPct >= 85
                ? 'bg-amber-600'
                : 'bg-blue-600'
            }`}
            style={{ transform: `scaleX(${budgetPct / 100})` }}
          />
        </div>
      </div>

      {/* Safeguard notice */}
      {safeguardNotice && (
        <div className="flex items-start gap-2.5 border-b border-amber-200 bg-amber-50 px-5 py-3 text-xs text-amber-900">
          <AlertTriangle className="mt-0.5 h-4 w-4 shrink-0 text-amber-700" aria-hidden="true" />
          <div>
            <span className="font-semibold">Safeguard Triggered: </span>
            <span>{safeguardNotice}</span>
          </div>
        </div>
      )}

      {/* Steps list */}
      <div className="divide-y divide-slate-200">
        {steps.length === 0 ? (
          <div className="px-5 py-10 text-center">
            <p className="text-sm font-medium text-slate-700">
              No steps executed yet
            </p>
            <p className="mt-1 text-xs text-slate-500">
              Submit a research question to watch the agent reason, select tools,
              fetch pages, and verify citations in real time.
            </p>
          </div>
        ) : (
          steps.map((step) => {
            const isStepActive = isRunning && !step.completedAt;
            return (
              <div key={step.stepNumber} className="px-5 py-4">
                {/* Step metadata header */}
                <div className="flex items-center justify-between gap-2 text-xs">
                  <div className="flex items-center gap-2 font-medium text-slate-900">
                    <span className="font-mono tabular-nums text-blue-700">
                      Step {step.stepNumber}
                    </span>
                    {step.nodeName && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="font-mono text-slate-600">
                          {step.nodeName}
                        </span>
                      </>
                    )}
                    {step.parallelBatch && (
                      <>
                        <span aria-hidden="true" className="text-slate-300">·</span>
                        <span className="text-slate-600">
                          Parallel batch ({step.toolCalls.length} tools)
                        </span>
                      </>
                    )}
                  </div>

                  <div className="flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-slate-500">
                    {isStepActive ? (
                      <span className="inline-flex items-center gap-1 text-blue-700">
                        <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                        Working
                      </span>
                    ) : (
                      <span>
                        +{(step.promptTokens + step.outputTokens).toLocaleString()} tok
                      </span>
                    )}
                  </div>
                </div>

                {/* Reasoning prose */}
                {step.thought && (
                  <p className="mt-2 text-[13px] leading-relaxed text-slate-700">
                    {step.thought}
                  </p>
                )}

                {/* Tool calls */}
                {step.toolCalls.length > 0 && (
                  <div className="mt-3 space-y-2">
                    {step.toolCalls.map((call) => {
                      const isExpanded = Boolean(expandedCalls[call.id]);
                      return (
                        <div
                          key={call.id}
                          className="rounded-lg border border-slate-200 bg-slate-50/60"
                        >
                          <button
                            type="button"
                            onClick={() => toggleCall(call.id)}
                            className="flex w-full items-start justify-between gap-3 px-3 py-2.5 text-left transition-colors hover:bg-slate-100/70 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600"
                          >
                            <div className="min-w-0 flex-1">
                              <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                                <ToolIcon name={call.name} />
                                <span className="font-mono font-semibold text-slate-900">
                                  {call.name}
                                </span>
                                <span className="truncate font-mono text-[11px] text-slate-600 max-w-[260px]">
                                  {formatPrimaryArg(call.name, call.args)}
                                </span>
                              </div>

                              {/* Tool result summary */}
                              <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs">
                                {call.status === 'running' && (
                                  <span className="inline-flex items-center gap-1 text-blue-700">
                                    <Loader2 className="h-3 w-3 animate-spin" aria-hidden="true" />
                                    Executing tool...
                                  </span>
                                )}
                                {call.status === 'success' && (
                                  <span className="inline-flex items-center gap-1 text-emerald-700">
                                    <CheckCircle2 className="h-3 w-3 shrink-0" aria-hidden="true" />
                                    <span className="text-slate-700">{call.summary}</span>
                                  </span>
                                )}
                                {call.status === 'error' && (
                                  <span className="inline-flex items-center gap-1 text-red-700">
                                    <AlertTriangle className="h-3 w-3 shrink-0" aria-hidden="true" />
                                    <span>{call.summary}</span>
                                  </span>
                                )}
                              </div>

                              {call.status !== 'running' && (
                                <div className="mt-1 flex items-center gap-1.5 text-[11px] text-slate-500 font-mono tabular-nums">
                                  <span>{call.durationMs ?? 0} ms</span>
                                  {call.cached && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="text-emerald-700 font-sans font-medium">
                                        Cache hit
                                      </span>
                                    </>
                                  )}
                                  {call.status === 'error' && (
                                    <>
                                      <span aria-hidden="true">·</span>
                                      <span className="text-amber-700 font-sans font-medium">
                                        Returned to LLM for recovery
                                      </span>
                                    </>
                                  )}
                                </div>
                              )}
                            </div>

                            <span className="mt-0.5 shrink-0 text-slate-400">
                              {isExpanded ? (
                                <ChevronDown className="h-4 w-4" aria-hidden="true" />
                              ) : (
                                <ChevronRight className="h-4 w-4" aria-hidden="true" />
                              )}
                            </span>
                          </button>

                          {isExpanded && (
                            <div className="border-t border-slate-200 bg-white px-3 py-2.5 text-xs">
                              <div className="font-medium text-slate-600">Arguments</div>
                              <pre className="mt-1 overflow-x-auto rounded bg-slate-50 p-2 font-mono text-[11px] text-slate-800">
                                {JSON.stringify(call.args, null, 2)}
                              </pre>
                              {call.rawPreview && (
                                <>
                                  <div className="mt-2.5 font-medium text-slate-600">
                                    Result Preview
                                  </div>
                                  <pre className="mt-1 max-h-40 overflow-auto whitespace-pre-wrap rounded bg-slate-50 p-2 font-mono text-[11px] text-slate-700">
                                    {call.rawPreview}
                                  </pre>
                                </>
                              )}
                            </div>
                          )}
                        </div>
                      );
                    })}
                  </div>
                )}
              </div>
            );
          })
        )}
      </div>
    </section>
  );
}
