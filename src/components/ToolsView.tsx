import { useEffect, useState } from 'react';
import { BookOpen, Calculator, Globe, Loader2, Play, Search, Trash2 } from 'lucide-react';
import type { AcademicPaperRecord, CacheStatsResponse, ToolName } from '../shared/types.ts';
import { PaperCitationPanel } from './PaperCitationPanel.tsx';

interface ToolsViewProps {
  cacheStats: CacheStatsResponse | null;
  onClearCache: () => Promise<void>;
  onRefreshCache: () => Promise<void>;
}

interface SemanticEntryPreview {
  id: string;
  question: string;
  scope: 'live' | 'demo';
  hasEmbedding: boolean;
  citationsCount: number;
  createdAt: string;
}

interface ToolTestResponse {
  name: ToolName;
  status: 'success' | 'error';
  summary: string;
  cached: boolean;
  durationMs: number;
  llmResponse: Record<string, unknown>;
  papers?: AcademicPaperRecord[];
}

export function ToolsView({
  cacheStats,
  onClearCache,
  onRefreshCache,
}: ToolsViewProps) {
  const [activeTool, setActiveTool] = useState<ToolName>('search_academic_papers');
  const [paperKeywords, setPaperKeywords] = useState('federated learning privacy edge');
  const [paperPublication, setPaperPublication] = useState('IEEE');
  const [searchQuery, setSearchQuery] = useState('ReAct reasoning and acting language models');
  const [fetchUrl, setFetchUrl] = useState('https://en.wikipedia.org/wiki/Server-sent_events');
  const [calcExpr, setCalcExpr] = useState('(24000 - 5420) / 24000 * 100');
  const [running, setRunning] = useState(false);
  const [output, setOutput] = useState<ToolTestResponse | null>(null);
  const [testedPapers, setTestedPapers] = useState<AcademicPaperRecord[]>([]);
  const [error, setError] = useState<string | null>(null);
  const [semanticEntries, setSemanticEntries] = useState<SemanticEntryPreview[]>([]);

  const loadSemanticEntries = async () => {
    try {
      const res = await fetch('/api/cache/semantic');
      if (res.ok) {
        const data = (await res.json()) as { entries: SemanticEntryPreview[] };
        setSemanticEntries(data.entries ?? []);
      }
    } catch {
      // ignore
    }
  };

  useEffect(() => {
    loadSemanticEntries();
  }, [cacheStats]);

  const runTool = async () => {
    setRunning(true);
    setError(null);
    setOutput(null);
    setTestedPapers([]);

    const args =
      activeTool === 'search_academic_papers'
        ? {
            keywords: paperKeywords,
            publication: paperPublication.trim() || undefined,
            max_results: 5,
          }
        : activeTool === 'web_search'
          ? { query: searchQuery, max_results: 5 }
          : activeTool === 'fetch_page'
            ? { url: fetchUrl, max_chars: 2500 }
            : { expression: calcExpr };

    try {
      const res = await fetch('/api/tools/test', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ tool: activeTool, args }),
      });
      const data = (await res.json()) as ToolTestResponse & { error?: string };
      if (!res.ok) {
        setError(data.error || `Tool request failed (${res.status})`);
      } else {
        setOutput(data);
        setTestedPapers(data.papers ?? []);
        await onRefreshCache();
      }
    } catch (err) {
      setError(err instanceof Error ? err.message : 'Network error calling tool endpoint');
    } finally {
      setRunning(false);
    }
  };

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Native Tool Inspector
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Test the three backend tools directly — including query caching, cleaned page extraction, and safe expression math.
          </p>
        </div>

        <button
          type="button"
          onClick={onClearCache}
          className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
        >
          <Trash2 className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
          <span>Clear Search &amp; Page Cache</span>
        </button>
      </div>

      {/* Cache metrics strip */}
      <div className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3 lg:grid-cols-6">
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Semantic Q&amp;A Entries</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {cacheStats?.semanticEntries ?? 0}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Semantic Cache Hits</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-emerald-700">
            {cacheStats?.semanticHits ?? 0}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Cached Searches</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {cacheStats?.searchEntries ?? 0}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Search Hits</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {cacheStats?.searchHits ?? 0}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Cached Pages</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {cacheStats?.pageEntries ?? 0}
          </div>
        </div>
        <div className="rounded-xl border border-slate-200 bg-white p-4">
          <div className="text-xs text-slate-500">Page Hits</div>
          <div className="mt-1 font-mono text-2xl font-semibold tabular-nums text-slate-900">
            {cacheStats?.pageHits ?? 0}
          </div>
        </div>
      </div>

      {/* Stored Semantic Q&A Cache Entries */}
      <div className="mt-6 rounded-xl border border-slate-200 bg-white">
        <div className="flex items-center justify-between border-b border-slate-200 px-5 py-3.5">
          <div>
            <h2 className="text-sm font-semibold text-slate-900">
              Semantic Q&amp;A Cache Memory
            </h2>
            <p className="mt-0.5 text-xs text-slate-500">
              Paraphrased questions matching at or above{' '}
              <span className="font-mono tabular-nums">
                {Math.round((cacheStats?.semanticThreshold ?? 0.85) * 100)}%
              </span>{' '}
              cosine similarity are answered directly from memory without calling external search or LLM tools.
            </p>
          </div>
        </div>
        {semanticEntries.length === 0 ? (
          <div className="px-5 py-6 text-xs text-slate-500">
            No semantic Q&amp;A entries cached yet. Run a research question in the Workspace tab to populate semantic memory.
          </div>
        ) : (
          <ul className="divide-y divide-slate-200">
            {semanticEntries.map((entry) => (
              <li
                key={entry.id}
                className="flex flex-wrap items-center justify-between gap-2 px-5 py-3 text-xs"
              >
                <span className="font-medium text-slate-900">{entry.question}</span>
                <span className="font-mono tabular-nums text-slate-500">
                  {entry.hasEmbedding ? 'gemini-embedding-2' : 'lexical'} ·{' '}
                  {entry.citationsCount} cites · {entry.scope}
                </span>
              </li>
            ))}
          </ul>
        )}
      </div>

      {/* Tool runner */}
      <div className="mt-6 rounded-xl border border-slate-200 bg-white">
        <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-5 py-3.5">
          <div
            role="tablist"
            aria-label="Select tool to inspect"
            className="flex items-center gap-1 rounded-lg bg-slate-100 p-1"
          >
            {(
              [
                { id: 'search_academic_papers', label: 'search_academic_papers', icon: BookOpen },
                { id: 'web_search', label: 'web_search', icon: Search },
                { id: 'fetch_page', label: 'fetch_page', icon: Globe },
                { id: 'calculator', label: 'calculator', icon: Calculator },
              ] as const
            ).map(({ id, label, icon: Icon }) => (
              <button
                key={id}
                type="button"
                role="tab"
                aria-selected={activeTool === id}
                onClick={() => {
                  setActiveTool(id);
                  setOutput(null);
                  setTestedPapers([]);
                  setError(null);
                }}
                className={`inline-flex items-center gap-1.5 rounded-md px-3 py-1.5 font-mono text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  activeTool === id
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                <Icon className="h-3.5 w-3.5" aria-hidden="true" />
                <span>{label}</span>
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={runTool}
            disabled={running}
            className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
          >
            {running ? (
              <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
            ) : (
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
            )}
            <span>{running ? 'Running...' : 'Execute Tool'}</span>
          </button>
        </div>

        <div className="p-5">
          {activeTool === 'search_academic_papers' && (
            <div className="grid grid-cols-1 gap-3 sm:grid-cols-3">
              <div className="sm:col-span-2">
                <label
                  htmlFor="tool-paper-keywords"
                  className="block text-xs font-medium text-slate-700"
                >
                  Research Keywords
                </label>
                <input
                  id="tool-paper-keywords"
                  type="text"
                  value={paperKeywords}
                  onChange={(e) => setPaperKeywords(e.target.value)}
                  placeholder="e.g. federated learning differential privacy"
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
              <div>
                <label
                  htmlFor="tool-paper-pub"
                  className="block text-xs font-medium text-slate-700"
                >
                  Publication (optional — leave blank for all)
                </label>
                <input
                  id="tool-paper-pub"
                  type="text"
                  value={paperPublication}
                  onChange={(e) => setPaperPublication(e.target.value)}
                  placeholder="IEEE, ACM, Springer, arXiv..."
                  className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
                />
              </div>
            </div>
          )}

          {activeTool === 'web_search' && (
            <div>
              <label
                htmlFor="tool-search-input"
                className="block text-xs font-medium text-slate-700"
              >
                Search Query (uses Tavily if configured, otherwise DuckDuckGo)
              </label>
              <input
                id="tool-search-input"
                type="text"
                value={searchQuery}
                onChange={(e) => setSearchQuery(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          )}

          {activeTool === 'fetch_page' && (
            <div>
              <label
                htmlFor="tool-fetch-input"
                className="block text-xs font-medium text-slate-700"
              >
                Public HTTP/HTTPS URL (blocks private/loopback addresses and strips HTML boilerplate)
              </label>
              <input
                id="tool-fetch-input"
                type="url"
                value={fetchUrl}
                onChange={(e) => setFetchUrl(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          )}

          {activeTool === 'calculator' && (
            <div>
              <label
                htmlFor="tool-calc-input"
                className="block text-xs font-medium text-slate-700"
              >
                Mathematical Expression (safe recursive parser; try dividing by zero to test graceful error return)
              </label>
              <input
                id="tool-calc-input"
                type="text"
                value={calcExpr}
                onChange={(e) => setCalcExpr(e.target.value)}
                className="mt-1.5 w-full rounded-lg border border-slate-200 px-3 py-2 font-mono text-sm text-slate-900 focus:border-blue-600 focus:outline-none"
              />
            </div>
          )}

          {error && (
            <div className="mt-4 rounded-lg border border-red-200 bg-red-50 px-4 py-3 text-xs text-red-800">
              {error}
            </div>
          )}

          {output && (
            <div className="mt-5">
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs text-slate-600">
                <span className="font-medium text-slate-900">
                  {output.status === 'success' ? 'Tool Succeeded' : 'Recoverable Tool Error'} — {output.summary}
                </span>
                <span className="font-mono tabular-nums text-slate-500">
                  {output.durationMs} ms{output.cached ? ' · cache hit' : ''}
                </span>
              </div>
              <pre className="mt-2 max-h-80 overflow-auto rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-xs text-slate-800">
                {JSON.stringify(output.llmResponse, null, 2)}
              </pre>
              {testedPapers.length > 0 && (
                <PaperCitationPanel
                  question={`Research papers on "${paperKeywords.trim() || 'selected topic'}"`}
                  researchSummary=""
                  demoMode={false}
                  papers={testedPapers}
                  publicationFilter={paperPublication.trim() || undefined}
                  onUpdatePapers={setTestedPapers}
                />
              )}
            </div>
          )}
        </div>
      </div>
    </div>
  );
}
