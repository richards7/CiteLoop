import { useMemo, useState } from 'react';
import { ArrowUpRight, Search, Trash2 } from 'lucide-react';
import type { AgentEngine, ResearchSessionRecord } from '../shared/types.ts';

interface HistoryViewProps {
  sessions: ResearchSessionRecord[];
  onOpenSession: (session: ResearchSessionRecord) => void;
  onDeleteSession: (id: string) => void;
  onClearAll: () => void;
  onStartNew: () => void;
}

export function HistoryView({
  sessions,
  onOpenSession,
  onDeleteSession,
  onClearAll,
  onStartNew,
}: HistoryViewProps) {
  const [query, setQuery] = useState('');
  const [engineFilter, setEngineFilter] = useState<'all' | AgentEngine>('all');

  const filtered = useMemo(() => {
    const q = query.trim().toLowerCase();
    return sessions.filter((s) => {
      if (engineFilter !== 'all' && s.engine !== engineFilter) return false;
      if (!q) return true;
      return (
        s.question.toLowerCase().includes(q) ||
        (s.result?.answer.toLowerCase().includes(q) ?? false)
      );
    });
  }, [sessions, query, engineFilter]);

  return (
    <div className="mx-auto max-w-[1200px] px-4 py-8 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-4">
        <div>
          <h1 className="text-2xl font-bold tracking-tight text-slate-900">
            Research History
          </h1>
          <p className="mt-1 text-sm text-slate-500">
            Review past runs, inspect full step traces, and compare token and step efficiency across engines.
          </p>
        </div>

        {sessions.length > 0 && (
          <button
            type="button"
            onClick={onClearAll}
            className="rounded-lg border border-slate-200 bg-white px-3.5 py-2 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            Clear History
          </button>
        )}
      </div>

      {/* Filter bar */}
      <div className="mt-6 flex flex-wrap items-center justify-between gap-3">
        <div className="relative min-w-[240px] flex-1 max-w-md">
          <Search
            className="pointer-events-none absolute left-3 top-1/2 h-4 w-4 -translate-y-1/2 text-slate-400"
            aria-hidden="true"
          />
          <input
            type="text"
            value={query}
            onChange={(e) => setQuery(e.target.value)}
            placeholder="Filter past questions..."
            className="w-full rounded-lg border border-slate-200 bg-white py-2 pl-9 pr-3 text-sm text-slate-900 placeholder:text-slate-400 focus:border-blue-600 focus:outline-none"
          />
        </div>

        <div
          role="group"
          aria-label="Filter by agent engine"
          className="flex items-center gap-1 rounded-lg bg-slate-100 p-1"
        >
          {(
            [
              { id: 'all', label: 'All Engines' },
              { id: 'custom-react', label: 'Custom ReAct' },
              { id: 'state-graph', label: 'State Graph' },
            ] as const
          ).map((opt) => (
            <button
              key={opt.id}
              type="button"
              onClick={() => setEngineFilter(opt.id)}
              className={`rounded-md px-3 py-1.5 text-xs font-medium transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                engineFilter === opt.id
                  ? 'bg-white text-slate-900 shadow-xs'
                  : 'text-slate-600 hover:text-slate-900'
              }`}
            >
              {opt.label}
            </button>
          ))}
        </div>
      </div>

      {/* Table */}
      <div className="mt-5 overflow-hidden rounded-xl border border-slate-200 bg-white">
        {filtered.length === 0 ? (
          <div className="px-6 py-14 text-center">
            <p className="text-sm font-medium text-slate-800">
              {sessions.length === 0
                ? 'No saved research runs yet'
                : 'No matching research runs'}
            </p>
            <p className="mt-1 text-xs text-slate-500">
              {sessions.length === 0
                ? 'Completed runs are stored locally so you can inspect traces and compare answers.'
                : 'Try adjusting your search query or engine filter.'}
            </p>
            {sessions.length === 0 && (
              <button
                type="button"
                onClick={onStartNew}
                className="mt-4 rounded-lg bg-blue-600 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-blue-700 cursor-pointer"
              >
                Start First Research Run
              </button>
            )}
          </div>
        ) : (
          <div className="overflow-x-auto">
            <table className="w-full text-left text-sm">
              <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
                <tr>
                  <th className="px-5 py-3">Question</th>
                  <th className="px-4 py-3 whitespace-nowrap">Engine</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Steps</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Tokens</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Sources</th>
                  <th className="px-4 py-3 whitespace-nowrap">Date</th>
                  <th className="px-4 py-3 text-right whitespace-nowrap">Actions</th>
                </tr>
              </thead>
              <tbody className="divide-y divide-slate-200">
                {filtered.map((session) => {
                  const res = session.result;
                  return (
                    <tr
                      key={session.id}
                      className="transition-colors hover:bg-slate-50/70"
                    >
                      <td className="max-w-md px-5 py-3.5">
                        <button
                          type="button"
                          onClick={() => onOpenSession(session)}
                          className="text-left font-medium text-slate-900 hover:text-blue-700 cursor-pointer line-clamp-2"
                        >
                          {session.question}
                        </button>
                      </td>
                      <td className="px-4 py-3.5 text-xs text-slate-600 whitespace-nowrap">
                        {session.engine === 'state-graph'
                          ? 'State Graph'
                          : 'Custom ReAct'}
                        {res?.demoMode ? ' · Demo' : ''}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                        {res ? `${res.stepsUsed}/${res.maxSteps}` : `${session.steps.length}`}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                        {res ? res.tokenUsage.totalTokens.toLocaleString() : '—'}
                      </td>
                      <td className="px-4 py-3.5 text-right font-mono text-xs tabular-nums text-slate-700 whitespace-nowrap">
                        {res ? res.citations.length : 0}
                      </td>
                      <td className="px-4 py-3.5 font-mono text-xs tabular-nums text-slate-500 whitespace-nowrap">
                        {new Date(session.createdAt).toLocaleString(undefined, {
                          month: 'short',
                          day: 'numeric',
                          hour: '2-digit',
                          minute: '2-digit',
                        })}
                      </td>
                      <td className="px-4 py-3.5 text-right whitespace-nowrap">
                        <div className="inline-flex items-center gap-1">
                          <button
                            type="button"
                            onClick={() => onOpenSession(session)}
                            aria-label="Open session"
                            className="rounded p-1.5 text-slate-500 transition-colors hover:bg-slate-100 hover:text-blue-700 cursor-pointer"
                          >
                            <ArrowUpRight className="h-4 w-4" aria-hidden="true" />
                          </button>
                          <button
                            type="button"
                            onClick={() => onDeleteSession(session.id)}
                            aria-label="Delete session"
                            className="rounded p-1.5 text-slate-400 transition-colors hover:bg-red-50 hover:text-red-700 cursor-pointer"
                          >
                            <Trash2 className="h-4 w-4" aria-hidden="true" />
                          </button>
                        </div>
                      </td>
                    </tr>
                  );
                })}
              </tbody>
            </table>
          </div>
        )}
      </div>
    </div>
  );
}
