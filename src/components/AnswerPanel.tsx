import { useState } from 'react';
import {
  AlertCircle,
  Check,
  Copy,
  Database,
  ExternalLink,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import type { AcademicPaperRecord, FinalAnswerPayload } from '../shared/types.ts';
import { MarkdownAnswer } from './MarkdownAnswer.tsx';
import { PaperCitationPanel } from './PaperCitationPanel.tsx';

interface AnswerPanelProps {
  question: string;
  isRunning: boolean;
  currentStepCount: number;
  result: FinalAnswerPayload | null;
  error: string | null;
  onRetry: () => void;
  onUseDemoMode: () => void;
  onUpdatePapers: (papers: AcademicPaperRecord[]) => void;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

export function AnswerPanel({
  question,
  isRunning,
  currentStepCount,
  result,
  error,
  onRetry,
  onUseDemoMode,
  onUpdatePapers,
}: AnswerPanelProps) {
  const [highlightedCitation, setHighlightedCitation] = useState<number | null>(null);
  const [copied, setCopied] = useState(false);

  const handleSelectCitation = (index: number) => {
    setHighlightedCitation(index);
    const el = document.getElementById(`verified-citation-${index}`);
    if (el) {
      el.scrollIntoView({ behavior: 'smooth', block: 'nearest' });
    }
    window.setTimeout(() => {
      setHighlightedCitation((prev) => (prev === index ? null : prev));
    }, 2400);
  };

  const handleCopy = async () => {
    if (!result) return;
    const sourcesText = result.citations
      .map((c) => `[${c.index}] ${c.title} — ${c.url}`)
      .join('\n');
    const fullText = sourcesText
      ? `${result.answer}\n\nVerified Sources:\n${sourcesText}`
      : result.answer;

    try {
      await navigator.clipboard.writeText(fullText);
      setCopied(true);
      window.setTimeout(() => setCopied(false), 1800);
    } catch {
      // ignore clipboard denial in restricted iframe
    }
  };

  return (
    <section
      aria-label="Research Answer and Citations"
      className="flex flex-col rounded-xl border border-slate-200 bg-white"
    >
      {/* Header */}
      <div className="flex flex-wrap items-center justify-between gap-3 border-b border-slate-200 px-6 py-4">
        <div className="min-w-0 flex-1">
          <h2 className="text-sm font-semibold text-slate-900">
            Synthesized Answer
          </h2>
          {result ? (
            <div className="mt-1 flex flex-wrap items-center gap-x-2 gap-y-0.5 text-xs text-slate-500 font-mono tabular-nums">
              {result.semanticCacheHit ? (
                <>
                  <span className="font-sans font-medium text-emerald-700">
                    Semantic cache hit (
                    {Math.round((result.semanticSimilarity ?? 1) * 100)}% match)
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>0 LLM tokens</span>
                  <span aria-hidden="true">·</span>
                  <span>{result.citations.length} verified sources</span>
                  <span aria-hidden="true">·</span>
                  <span>{result.durationMs} ms</span>
                </>
              ) : (
                <>
                  <span>
                    {result.stepsUsed}/{result.maxSteps} steps
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>
                    {result.tokenUsage.totalTokens.toLocaleString()} /{' '}
                    {result.tokenUsage.budget.toLocaleString()} tokens
                  </span>
                  <span aria-hidden="true">·</span>
                  <span>{result.citations.length} verified sources</span>
                  {result.cacheHits > 0 && (
                    <>
                      <span aria-hidden="true">·</span>
                      <span>{result.cacheHits} cache hits</span>
                    </>
                  )}
                  <span aria-hidden="true">·</span>
                  <span>{(result.durationMs / 1000).toFixed(1)}s</span>
                </>
              )}
              {result.demoMode && (
                <>
                  <span aria-hidden="true">·</span>
                  <span className="font-sans font-medium text-amber-700">
                    Offline Demo Replay
                  </span>
                </>
              )}
            </div>
          ) : (
            <p className="mt-0.5 text-xs text-slate-500">
              Citations are strictly restricted to URLs fetched via fetch_page.
            </p>
          )}
        </div>

        {result && (
          <button
            type="button"
            onClick={handleCopy}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer focus-visible:outline-2 focus-visible:outline-blue-600"
          >
            {copied ? (
              <>
                <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                <span>Copied</span>
              </>
            ) : (
              <>
                <Copy className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                <span>Copy Answer</span>
              </>
            )}
          </button>
        )}
      </div>

      {/* Body */}
      <div className="px-6 py-6">
        {error && (
          <div className="rounded-lg border border-red-200 bg-red-50 p-4 text-sm text-red-900">
            <div className="flex items-start gap-2.5">
              <AlertCircle className="mt-0.5 h-4 w-4 shrink-0 text-red-700" aria-hidden="true" />
              <div className="flex-1">
                <p className="font-semibold">Research Run Failed</p>
                <p className="mt-1 text-xs leading-relaxed text-red-800">{error}</p>
                <div className="mt-3 flex flex-wrap items-center gap-2">
                  <button
                    type="button"
                    onClick={onRetry}
                    className="rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 cursor-pointer"
                  >
                    Retry Research Run
                  </button>
                  {(error.toLowerCase().includes('gemini_api_key') ||
                    error.toLowerCase().includes('503') ||
                    error.toLowerCase().includes('429') ||
                    error.toLowerCase().includes('high demand')) && (
                    <button
                      type="button"
                      onClick={onUseDemoMode}
                      className="rounded-lg border border-red-300 bg-white px-3 py-1.5 text-xs font-medium text-red-900 transition-colors hover:bg-red-100/60 cursor-pointer"
                    >
                      Run Offline Demo Replay Instead
                    </button>
                  )}
                </div>
              </div>
            </div>
          </div>
        )}

        {!error && isRunning && !result && (
          <div className="py-10">
            <div className="flex items-center gap-2.5 text-sm font-medium text-slate-900">
              <Loader2 className="h-4 w-4 animate-spin text-blue-600" aria-hidden="true" />
              <span>
                Investigating your question (Step {Math.max(1, currentStepCount)})...
              </span>
            </div>
            <p className="mt-2 max-w-xl text-xs leading-relaxed text-slate-500">
              Follow the live execution trace on the right as the agent searches the web,
              reads primary pages, performs calculations, and prepares a grounded response.
            </p>
            <div className="mt-6 space-y-3 max-w-2xl">
              <div className="h-3.5 w-4/5 animate-pulse rounded bg-slate-100" />
              <div className="h-3.5 w-full animate-pulse rounded bg-slate-100" />
              <div className="h-3.5 w-3/4 animate-pulse rounded bg-slate-100" />
            </div>
          </div>
        )}

        {!error && !isRunning && !result && (
          <div className="py-12 text-center">
            <h3 className="text-base font-semibold text-slate-900 text-balance">
              Ask a multi-step research question
            </h3>
            <p className="mx-auto mt-2 max-w-md text-sm leading-relaxed text-slate-500">
              CiteLoop runs a transparent ReAct loop on the server: searching the web,
              fetching and cleaning full pages, evaluating math expressions, and verifying
              every citation against fetched URLs.
            </p>
          </div>
        )}

        {result && (
          <>
            {result.semanticCacheHit && (
              <div className="mb-5 flex items-start gap-2.5 rounded-lg border border-emerald-200 bg-emerald-50/70 px-4 py-3 text-xs text-emerald-900">
                <Database
                  className="mt-0.5 h-4 w-4 shrink-0 text-emerald-700"
                  aria-hidden="true"
                />
                <div className="min-w-0">
                  <span className="font-semibold">
                    Served from Semantic Cache Memory
                  </span>
                  <span className="mx-1.5 text-emerald-600" aria-hidden="true">
                    ·
                  </span>
                  <span className="font-mono tabular-nums">
                    {Math.round((result.semanticSimilarity ?? 1) * 1000) / 10}%{' '}
                    {result.semanticMatchMethod ?? 'semantic'} match
                  </span>
                  {result.matchedQuestion && (
                    <p className="mt-1 text-emerald-800">
                      Matched cached question: &ldquo;{result.matchedQuestion}&rdquo;
                    </p>
                  )}
                </div>
              </div>
            )}

            {question && (
              <div className="mb-5 border-b border-slate-100 pb-4">
                <div className="text-xs font-medium text-slate-500">
                  Research Question
                </div>
                <h3 className="mt-1 text-lg font-semibold text-slate-900 text-balance">
                  {question}
                </h3>
              </div>
            )}

            <MarkdownAnswer
              content={result.answer}
              citations={result.citations}
              onSelectCitation={handleSelectCitation}
            />

            {result.papers && result.papers.length > 0 && (
              <PaperCitationPanel
                question={question}
                researchSummary={result.answer}
                demoMode={result.demoMode}
                papers={result.papers}
                publicationFilter={result.publicationFilter}
                onUpdatePapers={onUpdatePapers}
              />
            )}

            {/* Citation Audit Verification Notice */}
            <div className="mt-6 border-t border-slate-200 pt-5">
              <div className="flex flex-wrap items-center justify-between gap-2">
                <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <span>Verified Fetched Sources ({result.citations.length})</span>
                </div>
                <div className="text-xs text-slate-500 font-mono tabular-nums">
                  <span>{result.citationAudit.fetchedCount} pages fetched</span>
                  {result.citationAudit.removedUnfetchedUrls.length > 0 && (
                    <>
                      <span aria-hidden="true" className="mx-1.5">·</span>
                      <span className="text-amber-700 font-sans">
                        {result.citationAudit.removedUnfetchedUrls.length} unfetched URL(s) filtered
                      </span>
                    </>
                  )}
                </div>
              </div>

              {result.citations.length === 0 ? (
                <p className="mt-3 text-xs text-slate-500">
                  No external web pages were fetched for this answer (e.g., pure calculation or synthesis without fetched pages).
                </p>
              ) : (
                <ol className="mt-3 divide-y divide-slate-100 rounded-lg border border-slate-200">
                  {result.citations.map((citation) => {
                    const isHighlighted = highlightedCitation === citation.index;
                    const safeHref = isSafeHttpUrl(citation.url) ? citation.url : undefined;
                    return (
                      <li
                        key={citation.index}
                        id={`verified-citation-${citation.index}`}
                        className={`px-4 py-3 transition-colors ${
                          isHighlighted ? 'bg-blue-50/70' : 'bg-white'
                        }`}
                      >
                        <div className="flex items-start justify-between gap-3">
                          <div className="min-w-0 flex-1">
                            <div className="flex items-baseline gap-2">
                              <span className="font-mono text-xs font-semibold text-blue-700 tabular-nums">
                                [{citation.index}]
                              </span>
                              {safeHref ? (
                                <a
                                  href={safeHref}
                                  target="_blank"
                                  rel="noopener noreferrer"
                                  className="text-sm font-medium text-slate-900 hover:text-blue-700 hover:underline"
                                >
                                  {citation.title}
                                </a>
                              ) : (
                                <span className="text-sm font-medium text-slate-900">
                                  {citation.title}
                                </span>
                              )}
                            </div>
                            <div className="mt-0.5 text-xs text-slate-500 truncate font-mono">
                              {citation.domain} · {citation.url}
                            </div>
                            {citation.excerpt && (
                              <p className="mt-1.5 text-xs leading-relaxed text-slate-600 line-clamp-2">
                                {citation.excerpt}
                              </p>
                            )}
                          </div>

                          {safeHref && (
                            <a
                              href={safeHref}
                              target="_blank"
                              rel="noopener noreferrer"
                              aria-label={`Open source ${citation.index}`}
                              className="mt-0.5 shrink-0 rounded p-1.5 text-slate-400 transition-colors hover:bg-slate-100 hover:text-slate-700"
                            >
                              <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                            </a>
                          )}
                        </div>
                      </li>
                    );
                  })}
                </ol>
              )}
            </div>
          </>
        )}
      </div>
    </section>
  );
}
