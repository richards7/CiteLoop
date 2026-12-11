import { useCallback, useEffect, useRef, useState } from 'react';
import {
  ArrowRight,
  Clock,
  Database,
  Square,
  Trash2,
} from 'lucide-react';
import type {
  AcademicPaperRecord,
  AgentEngine,
  AgentStepTrace,
  CacheStatsResponse,
  FinalAnswerPayload,
  ResearchSSEEvent,
  ResearchSessionRecord,
} from './shared/types.ts';
import { streamResearchSSE } from './lib/sseClient.ts';
import { AnswerPanel } from './components/AnswerPanel.tsx';
import { ArchitectureView } from './components/ArchitectureView.tsx';
import { ExecutionTrace } from './components/ExecutionTrace.tsx';
import { HistoryView } from './components/HistoryView.tsx';
import { TopBar, type ActiveTab } from './components/TopBar.tsx';
import { ToolsView } from './components/ToolsView.tsx';

const STORAGE_KEY = 'citeloop_research_sessions_v1';

const STARTER_QUESTIONS = [
  {
    title: 'IEEE LLM Papers & Citation Report',
    prompt:
      "Research on keyword 'LLM' in IEEE research papers, provide downloadable paper documents for my system, ask me to manually fill missing citation details to proceed, and generate the verified post-citation report.",
    publication: 'IEEE',
  },
  {
    title: 'Web Transport & Streaming',
    prompt:
      'Compare Server-Sent Events (SSE) and WebSockets for streaming LLM agent steps, including browser reconnection and HTTP/2 behavior.',
    publication: '',
  },
  {
    title: 'Battery Chemistry Economics',
    prompt:
      'Compare LFP and NMC lithium-ion battery energy density and cycle life, and calculate the percentage advantage of LFP cycle life.',
    publication: '',
  },
];

function loadSavedSessions(): ResearchSessionRecord[] {
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed = JSON.parse(raw) as unknown;
    return Array.isArray(parsed) ? (parsed as ResearchSessionRecord[]) : [];
  } catch {
    return [];
  }
}

export default function App() {
  const [activeTab, setActiveTab] = useState<ActiveTab>('workspace');
  const [questionInput, setQuestionInput] = useState('');
  const [activeQuestion, setActiveQuestion] = useState('');
  const [publication, setPublication] = useState<string>('');
  const [engine, setEngine] = useState<AgentEngine>('custom-react');
  const [maxSteps, setMaxSteps] = useState<number>(8);
  const [tokenBudget, setTokenBudget] = useState<number>(24_000);
  const [demoMode, setDemoMode] = useState<boolean>(false);
  const [bypassCache, setBypassCache] = useState<boolean>(false);

  const [isRunning, setIsRunning] = useState<boolean>(false);
  const [steps, setSteps] = useState<AgentStepTrace[]>([]);
  const [result, setResult] = useState<FinalAnswerPayload | null>(null);
  const [error, setError] = useState<string | null>(null);
  const [safeguardNotice, setSafeguardNotice] = useState<string | undefined>(undefined);
  const [sessions, setSessions] = useState<ResearchSessionRecord[]>(() =>
    loadSavedSessions()
  );
  const [cacheStats, setCacheStats] = useState<CacheStatsResponse | null>(null);
  const [geminiConfigured, setGeminiConfigured] = useState<boolean>(true);
  const [searchProvider, setSearchProvider] = useState<string>('duckduckgo');

  const abortRef = useRef<AbortController | null>(null);
  const stepsRef = useRef<AgentStepTrace[]>([]);
  const safeguardRef = useRef<string | undefined>(undefined);
  const composerRef = useRef<HTMLTextAreaElement | null>(null);

  const refreshHealthAndCache = useCallback(async () => {
    try {
      const res = await fetch('/api/health');
      if (!res.ok) return;
      const data = (await res.json()) as {
        geminiConfigured: boolean;
        searchProvider: string;
        cache: CacheStatsResponse;
      };
      setGeminiConfigured(data.geminiConfigured);
      setSearchProvider(data.searchProvider);
      setCacheStats(data.cache);
    } catch {
      // ignore transient startup polling error
    }
  }, []);

  useEffect(() => {
    refreshHealthAndCache();
  }, [refreshHealthAndCache]);

  useEffect(() => {
    try {
      window.localStorage.setItem(STORAGE_KEY, JSON.stringify(sessions.slice(0, 30)));
    } catch {
      // ignore storage quota errors
    }
  }, [sessions]);

  const handleClearCache = useCallback(async () => {
    try {
      const res = await fetch('/api/cache/clear', { method: 'POST' });
      if (res.ok) {
        const data = (await res.json()) as { stats: CacheStatsResponse };
        setCacheStats(data.stats);
      }
    } catch {
      // ignore
    }
  }, []);

  const handleStop = useCallback(() => {
    abortRef.current?.abort();
    abortRef.current = null;
    setIsRunning(false);
  }, []);

  const handleNewResearch = useCallback(() => {
    handleStop();
    setActiveTab('workspace');
    setQuestionInput('');
    setActiveQuestion('');
    setSteps([]);
    stepsRef.current = [];
    setResult(null);
    setError(null);
    setSafeguardNotice(undefined);
    safeguardRef.current = undefined;
    window.setTimeout(() => composerRef.current?.focus(), 40);
  }, [handleStop]);

  const runResearch = useCallback(
    async (
      promptText: string,
      overrideEngine?: AgentEngine,
      overrideDemoMode?: boolean,
      overridePublication?: string
    ) => {
      const trimmed = promptText.trim();
      if (!trimmed || trimmed.length < 3) {
        setError('Please enter a research question (at least 3 characters).');
        return;
      }

      abortRef.current?.abort();
      const controller = new AbortController();
      abortRef.current = controller;

      const selectedEngine = overrideEngine ?? engine;
      const selectedDemo = overrideDemoMode ?? demoMode;
      const selectedPublication =
        overridePublication !== undefined ? overridePublication : publication;

      setActiveTab('workspace');
      setQuestionInput(trimmed);
      setActiveQuestion(trimmed);
      setIsRunning(true);
      setSteps([]);
      stepsRef.current = [];
      setResult(null);
      setError(null);
      setSafeguardNotice(undefined);
      safeguardRef.current = undefined;

      const updateStepsState = (updater: (prev: AgentStepTrace[]) => AgentStepTrace[]) => {
        const next = updater(stepsRef.current);
        stepsRef.current = next;
        setSteps(next);
      };

      const handleEvent = (event: ResearchSSEEvent) => {
        switch (event.type) {
          case 'step_started': {
            updateStepsState((prev) => [
              ...prev,
              {
                stepNumber: event.stepNumber,
                nodeName: event.nodeName,
                thought: '',
                parallelBatch: false,
                toolCalls: [],
                promptTokens: 0,
                outputTokens: 0,
                totalTokensAfterStep:
                  prev.length > 0 ? prev[prev.length - 1].totalTokensAfterStep : 0,
                startedAt: event.startedAt,
              },
            ]);
            break;
          }

          case 'thought': {
            updateStepsState((prev) =>
              prev.map((step) =>
                step.stepNumber === event.stepNumber
                  ? {
                      ...step,
                      nodeName: event.nodeName ?? step.nodeName,
                      thought: event.thought,
                    }
                  : step
              )
            );
            break;
          }

          case 'tool_call': {
            updateStepsState((prev) =>
              prev.map((step) =>
                step.stepNumber === event.stepNumber
                  ? {
                      ...step,
                      parallelBatch: event.parallelCount > 1,
                      toolCalls: [
                        ...step.toolCalls,
                        {
                          id: event.callId,
                          name: event.name,
                          args: event.args,
                          status: 'running',
                        },
                      ],
                    }
                  : step
              )
            );
            break;
          }

          case 'tool_result': {
            updateStepsState((prev) =>
              prev.map((step) =>
                step.stepNumber === event.stepNumber
                  ? {
                      ...step,
                      toolCalls: step.toolCalls.map((tc) =>
                        tc.id === event.callId
                          ? {
                              ...tc,
                              status: event.status,
                              summary: event.summary,
                              error: event.error,
                              cached: event.cached,
                              durationMs: event.durationMs,
                              rawPreview: event.rawPreview,
                            }
                          : tc
                      ),
                    }
                  : step
              )
            );
            break;
          }

          case 'step_completed': {
            updateStepsState((prev) =>
              prev.map((step) =>
                step.stepNumber === event.stepNumber
                  ? {
                      ...step,
                      nodeName: event.nodeName ?? step.nodeName,
                      promptTokens: event.promptTokens,
                      outputTokens: event.outputTokens,
                      totalTokensAfterStep: event.totalTokens,
                      completedAt: event.completedAt,
                    }
                  : step
              )
            );
            break;
          }

          case 'safeguard_triggered': {
            safeguardRef.current = event.message;
            setSafeguardNotice(event.message);
            break;
          }

          case 'final_answer': {
            setResult(event.payload);
            const record: ResearchSessionRecord = {
              id: `${Date.now()}-${Math.random().toString(36).slice(2, 7)}`,
              question: trimmed,
              engine: selectedEngine,
              createdAt: new Date().toISOString(),
              steps: stepsRef.current,
              result: event.payload,
              safeguardNotice: safeguardRef.current,
            };
            setSessions((prev) => [record, ...prev].slice(0, 30));
            refreshHealthAndCache();
            break;
          }

          case 'error': {
            if (event.code !== 'CANCELLED') {
              setError(event.message);
            }
            break;
          }

          default:
            break;
        }
      };

      try {
        await streamResearchSSE(
          {
            question: trimmed,
            publication: selectedPublication.trim() || undefined,
            engine: selectedEngine,
            maxSteps,
            tokenBudget,
            demoMode: selectedDemo,
            bypassCache,
          },
          handleEvent,
          controller.signal
        );
      } catch (err) {
        if ((err as Error).name !== 'AbortError') {
          setError(
            err instanceof Error ? err.message : 'Lost connection to streaming endpoint.'
          );
        }
      } finally {
        setIsRunning(false);
        if (abortRef.current === controller) {
          abortRef.current = null;
        }
      }
    },
    [engine, maxSteps, tokenBudget, demoMode, bypassCache, publication, refreshHealthAndCache]
  );

  const handleUpdatePapers = useCallback((updatedPapers: AcademicPaperRecord[]) => {
    setResult((prev) => (prev ? { ...prev, papers: updatedPapers } : prev));
    setSessions((prev) => {
      if (prev.length === 0) return prev;
      const [first, ...rest] = prev;
      if (!first.result) return prev;
      return [
        { ...first, result: { ...first.result, papers: updatedPapers } },
        ...rest,
      ];
    });
  }, []);

  const handleOpenSession = (session: ResearchSessionRecord) => {
    handleStop();
    setActiveTab('workspace');
    setQuestionInput(session.question);
    setActiveQuestion(session.question);
    setEngine(session.engine);
    setSteps(session.steps);
    stepsRef.current = session.steps;
    setResult(session.result);
    setError(session.error ?? null);
    setSafeguardNotice(session.safeguardNotice);
    safeguardRef.current = session.safeguardNotice;
  };

  const handleDeleteSession = (id: string) => {
    setSessions((prev) => prev.filter((s) => s.id !== id));
  };

  const handleLaunchFromArchitecture = (
    targetEngine: AgentEngine,
    sampleQuestion: string
  ) => {
    setEngine(targetEngine);
    runResearch(sampleQuestion, targetEngine);
  };

  return (
    <div className="min-h-screen bg-slate-50 text-slate-900">
      <TopBar
        activeTab={activeTab}
        onSelectTab={setActiveTab}
        onNewResearch={handleNewResearch}
      />

      {activeTab === 'workspace' && (
        <div className="mx-auto flex max-w-[1440px] flex-col lg:flex-row">
          {/* Left Workspace Sidebar */}
          <aside className="w-full shrink-0 border-b border-slate-200 bg-white lg:w-[272px] lg:min-h-[calc(100vh-3.5rem)] lg:border-b-0 lg:border-r">
            <div className="p-5">
              <h2 className="text-xs font-semibold text-slate-900">
                Sample Research Prompts
              </h2>
              <div className="mt-3 space-y-2">
                {STARTER_QUESTIONS.map((item) => (
                  <button
                    key={item.title}
                    type="button"
                    disabled={isRunning}
                    onClick={() => {
                      setPublication(item.publication);
                      runResearch(item.prompt, undefined, undefined, item.publication);
                    }}
                    className="w-full rounded-lg border border-slate-200 bg-slate-50/70 p-3 text-left transition-colors hover:border-slate-300 hover:bg-slate-100/70 disabled:opacity-50 cursor-pointer"
                  >
                    <div className="text-xs font-semibold text-slate-900">
                      {item.title}
                    </div>
                    <p className="mt-1 line-clamp-2 text-xs leading-relaxed text-slate-600">
                      {item.prompt}
                    </p>
                  </button>
                ))}
              </div>
            </div>

            <div className="border-t border-slate-200 p-5">
              <div className="flex items-center justify-between">
                <h2 className="text-xs font-semibold text-slate-900">
                  Recent Sessions
                </h2>
                {sessions.length > 0 && (
                  <button
                    type="button"
                    onClick={() => setActiveTab('history')}
                    className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
                  >
                    View all
                  </button>
                )}
              </div>

              {sessions.length === 0 ? (
                <p className="mt-2.5 text-xs text-slate-500">
                  Your completed research sessions will appear here for quick replay.
                </p>
              ) : (
                <ul className="mt-3 space-y-1.5">
                  {sessions.slice(0, 6).map((s) => (
                    <li key={s.id} className="group flex items-center gap-1">
                      <button
                        type="button"
                        onClick={() => handleOpenSession(s)}
                        className="min-w-0 flex-1 rounded-md px-2.5 py-2 text-left transition-colors hover:bg-slate-100 cursor-pointer"
                      >
                        <div className="truncate text-xs font-medium text-slate-800">
                          {s.question}
                        </div>
                        <div className="mt-0.5 flex items-center gap-1.5 font-mono text-[11px] tabular-nums text-slate-500">
                          <Clock className="h-3 w-3 shrink-0" aria-hidden="true" />
                          <span>
                            {s.result
                              ? `${s.result.stepsUsed} steps · ${s.result.citations.length} cites`
                              : 'Incomplete'}
                          </span>
                        </div>
                      </button>
                      <button
                        type="button"
                        onClick={() => handleDeleteSession(s.id)}
                        aria-label="Remove session"
                        className="rounded p-1.5 text-slate-400 opacity-0 transition-opacity hover:bg-red-50 hover:text-red-700 group-hover:opacity-100 focus:opacity-100 cursor-pointer"
                      >
                        <Trash2 className="h-3.5 w-3.5" aria-hidden="true" />
                      </button>
                    </li>
                  ))}
                </ul>
              )}
            </div>

            <div className="border-t border-slate-200 p-5">
              <div className="flex items-center justify-between">
                <div className="flex items-center gap-1.5 text-xs font-semibold text-slate-900">
                  <Database className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  <span>Query &amp; Page Cache</span>
                </div>
                <button
                  type="button"
                  onClick={handleClearCache}
                  className="text-xs font-medium text-slate-500 hover:text-slate-900 cursor-pointer"
                >
                  Clear
                </button>
              </div>
              <dl className="mt-2.5 space-y-1.5 text-xs">
                <div className="flex items-center justify-between text-slate-600">
                  <dt>Search provider</dt>
                  <dd className="font-mono capitalize text-slate-900">
                    {searchProvider}
                  </dd>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <dt>Semantic Q&amp;A</dt>
                  <dd className="font-mono tabular-nums text-emerald-700 font-medium">
                    {cacheStats?.semanticEntries ?? 0} ({cacheStats?.semanticHits ?? 0} hits)
                  </dd>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <dt>Cached queries</dt>
                  <dd className="font-mono tabular-nums text-slate-900">
                    {cacheStats?.searchEntries ?? 0} ({cacheStats?.searchHits ?? 0} hits)
                  </dd>
                </div>
                <div className="flex items-center justify-between text-slate-600">
                  <dt>Cached pages</dt>
                  <dd className="font-mono tabular-nums text-slate-900">
                    {cacheStats?.pageEntries ?? 0} ({cacheStats?.pageHits ?? 0} hits)
                  </dd>
                </div>
              </dl>
            </div>
          </aside>

          {/* Main Workspace Area */}
          <main className="min-w-0 flex-1 p-4 sm:p-6">
            {/* Query Composer */}
            <form
              onSubmit={(e) => {
                e.preventDefault();
                runResearch(questionInput);
              }}
              className="rounded-xl border border-slate-200 bg-white p-5"
            >
              <div className="flex flex-wrap items-baseline justify-between gap-2">
                <label
                  htmlFor="research-question-input"
                  className="text-sm font-semibold text-slate-900"
                >
                  Research Question
                </label>
                <span className="text-xs text-slate-500">
                  Tools: search_academic_papers · web_search · fetch_page · calculator
                </span>
              </div>

              <textarea
                ref={composerRef}
                id="research-question-input"
                rows={3}
                value={questionInput}
                onChange={(e) => setQuestionInput(e.target.value)}
                onKeyDown={(e) => {
                  if ((e.metaKey || e.ctrlKey) && e.key === 'Enter' && !isRunning) {
                    e.preventDefault();
                    runResearch(questionInput);
                  }
                }}
                placeholder="Ask a complex question that requires searching the web, reading primary sources, and verifying numbers..."
                className="mt-2.5 w-full resize-none rounded-lg border border-slate-200 bg-slate-50/50 px-3.5 py-2.5 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:bg-white focus:outline-none"
              />

              {/* Controls Toolbar */}
              <div className="mt-3.5 flex flex-wrap items-center justify-between gap-3">
                <div className="flex flex-wrap items-center gap-3">
                  {/* Engine Segmented Control */}
                  <div
                    role="group"
                    aria-label="Agent loop engine"
                    className="flex items-center gap-1 rounded-lg bg-slate-100 p-1"
                  >
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => setEngine('custom-react')}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        engine === 'custom-react'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      Custom ReAct
                    </button>
                    <button
                      type="button"
                      disabled={isRunning}
                      onClick={() => setEngine('state-graph')}
                      className={`rounded-md px-2.5 py-1 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                        engine === 'state-graph'
                          ? 'bg-white text-slate-900 shadow-xs'
                          : 'text-slate-600 hover:text-slate-900'
                      }`}
                    >
                      State Graph
                    </button>
                  </div>

                  {/* Publication Filter */}
                  <label className="flex items-center gap-1.5 text-xs text-slate-600">
                    <span>Publication</span>
                    <select
                      aria-label="Publication filter"
                      disabled={isRunning}
                      value={publication}
                      onChange={(e) => setPublication(e.target.value)}
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      <option value="">Any publication</option>
                      <option value="IEEE">IEEE (IEEE Xplore)</option>
                      <option value="ACM">ACM Digital Library</option>
                      <option value="Springer">Springer</option>
                      <option value="Elsevier">Elsevier / ScienceDirect</option>
                      <option value="arXiv">arXiv (Direct PDF)</option>
                      <option value="Nature">Nature</option>
                      <option value="MDPI">MDPI (Open Access)</option>
                    </select>
                  </label>

                  {/* Step cap */}
                  <label className="flex items-center gap-1.5 text-xs text-slate-600">
                    <span>Max steps</span>
                    <select
                      aria-label="Maximum steps"
                      disabled={isRunning}
                      value={maxSteps}
                      onChange={(e) => setMaxSteps(Number(e.target.value))}
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      <option value={4}>4</option>
                      <option value={6}>6</option>
                      <option value={8}>8</option>
                    </select>
                  </label>

                  {/* Token budget */}
                  <label className="flex items-center gap-1.5 text-xs text-slate-600">
                    <span>Token budget</span>
                    <select
                      aria-label="Token budget"
                      disabled={isRunning}
                      value={tokenBudget}
                      onChange={(e) => setTokenBudget(Number(e.target.value))}
                      className="rounded-md border border-slate-200 bg-white px-2 py-1 font-mono text-xs tabular-nums text-slate-900 focus:border-blue-600 focus:outline-none"
                    >
                      <option value={12000}>12,000</option>
                      <option value={24000}>24,000</option>
                      <option value={36000}>36,000</option>
                    </select>
                  </label>

                  {/* Explicit Offline Demo Replay toggle */}
                  <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      disabled={isRunning}
                      checked={demoMode}
                      onChange={(e) => setDemoMode(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span>Offline demo replay</span>
                  </label>

                  {/* Optional Semantic Cache Bypass */}
                  <label className="flex items-center gap-1.5 text-xs text-slate-600 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      disabled={isRunning}
                      checked={bypassCache}
                      onChange={(e) => setBypassCache(e.target.checked)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span>Bypass cache</span>
                  </label>
                </div>

                {/* Primary CTA */}
                <div className="flex items-center gap-2">
                  {!geminiConfigured && !demoMode && (
                    <span className="text-xs text-amber-700">
                      GEMINI_API_KEY not detected
                    </span>
                  )}
                  {isRunning ? (
                    <button
                      type="button"
                      onClick={handleStop}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-red-700 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-red-800 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <Square className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Stop Run</span>
                    </button>
                  ) : (
                    <button
                      type="submit"
                      disabled={questionInput.trim().length < 3}
                      className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:bg-slate-300 disabled:text-slate-500 whitespace-nowrap shrink-0 cursor-pointer"
                    >
                      <span>Run Research</span>
                      <ArrowRight className="h-3.5 w-3.5" aria-hidden="true" />
                    </button>
                  )}
                </div>
              </div>
            </form>

            {/* Live Two-Column Workspace */}
            <div className="mt-5 grid grid-cols-1 gap-5 xl:grid-cols-12 items-start">
              <div className="xl:col-span-7">
                <AnswerPanel
                  question={activeQuestion}
                  isRunning={isRunning}
                  currentStepCount={steps.length}
                  result={result}
                  error={error}
                  onRetry={() => {
                    runResearch(activeQuestion || questionInput, engine, demoMode);
                  }}
                  onUseDemoMode={() => {
                    setDemoMode(true);
                    runResearch(activeQuestion || questionInput, engine, true);
                  }}
                  onUpdatePapers={handleUpdatePapers}
                />
              </div>

              <div className="xl:col-span-5">
                <ExecutionTrace
                  steps={steps}
                  isRunning={isRunning}
                  maxSteps={maxSteps}
                  tokenBudget={tokenBudget}
                  engine={engine}
                  safeguardNotice={safeguardNotice}
                />
              </div>
            </div>
          </main>
        </div>
      )}

      {activeTab === 'history' && (
        <HistoryView
          sessions={sessions}
          onOpenSession={handleOpenSession}
          onDeleteSession={handleDeleteSession}
          onClearAll={() => setSessions([])}
          onStartNew={handleNewResearch}
        />
      )}

      {activeTab === 'architecture' && (
        <ArchitectureView onLaunchInEngine={handleLaunchFromArchitecture} />
      )}

      {activeTab === 'tools' && (
        <ToolsView
          cacheStats={cacheStats}
          onClearCache={handleClearCache}
          onRefreshCache={refreshHealthAndCache}
        />
      )}
    </div>
  );
}
