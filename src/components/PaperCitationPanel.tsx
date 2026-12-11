import { useState } from 'react';
import {
  AlertTriangle,
  BookOpen,
  Check,
  CheckCircle2,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileText,
  ShieldCheck,
} from 'lucide-react';
import type { AcademicPaperRecord } from '../shared/types.ts';
import { recomputePaperCitation } from '../shared/citationFormatter.ts';

type CitationStyle = 'ieee' | 'apa' | 'bibtex';

interface PaperCitationPanelProps {
  papers: AcademicPaperRecord[];
  publicationFilter?: string;
  onUpdatePapers: (next: AcademicPaperRecord[]) => void;
}

function isSafeHttpUrl(url: string): boolean {
  try {
    const parsed = new URL(url);
    return parsed.protocol === 'http:' || parsed.protocol === 'https:';
  } catch {
    return false;
  }
}

function triggerFileDownload(filename: string, content: string, mimeType: string) {
  const blob = new Blob([content], { type: mimeType });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  URL.revokeObjectURL(url);
}

interface DraftFields {
  authors: string;
  year: string;
  venue: string;
  doi: string;
  volume: string;
  issue: string;
  pages: string;
}

export function PaperCitationPanel({
  papers,
  publicationFilter,
  onUpdatePapers,
}: PaperCitationPanelProps) {
  const [style, setStyle] = useState<CitationStyle>('ieee');
  const [editingIds, setEditingIds] = useState<Record<string, boolean>>(() => {
    const initial: Record<string, boolean> = {};
    for (const p of papers) {
      if (p.citationStatus === 'needs_manual_input') {
        initial[p.id] = true;
      }
    }
    return initial;
  });
  const [drafts, setDrafts] = useState<Record<string, DraftFields>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);

  if (papers.length === 0) return null;

  const completeCount = papers.filter((p) => p.citationStatus === 'complete').length;
  const needsInputCount = papers.length - completeCount;
  const acknowledgedCount = papers.filter((p) => p.acknowledged).length;

  const getDraft = (paper: AcademicPaperRecord): DraftFields => {
    return (
      drafts[paper.id] ?? {
        authors: paper.authors.join(', '),
        year: paper.year,
        venue: paper.venue,
        doi: paper.doi,
        volume: paper.volume,
        issue: paper.issue,
        pages: paper.pages,
      }
    );
  };

  const updateDraft = (paper: AcademicPaperRecord, patch: Partial<DraftFields>) => {
    setDrafts((prev) => ({
      ...prev,
      [paper.id]: { ...getDraft(paper), ...patch },
    }));
  };

  const handleSaveManualCitation = (paper: AcademicPaperRecord) => {
    const draft = getDraft(paper);
    const updated = recomputePaperCitation({
      ...paper,
      authors: draft.authors
        .split(',')
        .map((a) => a.trim())
        .filter(Boolean),
      year: draft.year.trim(),
      venue: draft.venue.trim(),
      doi: draft.doi.trim(),
      volume: draft.volume.trim(),
      issue: draft.issue.trim(),
      pages: draft.pages.trim(),
    });

    onUpdatePapers(papers.map((p) => (p.id === paper.id ? updated : p)));
    if (updated.citationStatus === 'complete') {
      setEditingIds((prev) => ({ ...prev, [paper.id]: false }));
    }
  };

  const handleToggleAcknowledge = (paperId: string) => {
    onUpdatePapers(
      papers.map((p) =>
        p.id === paperId ? { ...p, acknowledged: !p.acknowledged } : p
      )
    );
  };

  const handleCopyCitation = async (paper: AcademicPaperRecord) => {
    const text = paper.formattedCitations[style];
    try {
      await navigator.clipboard.writeText(text);
      setCopiedId(paper.id);
      window.setTimeout(() => setCopiedId(null), 1600);
    } catch {
      // ignore clipboard restriction
    }
  };

  const handleDownloadAllBibTeX = () => {
    const bib = papers.map((p) => p.formattedCitations.bibtex).join('\n\n');
    triggerFileDownload('citeloop-references.bib', bib, 'application/x-bibtex;charset=utf-8');
  };

  const handleDownloadReferenceSheet = () => {
    const lines = [
      'CiteLoop Verified Reference List & Plagiarism-Prevention Acknowledgment',
      `Generated: ${new Date().toISOString()}`,
      `Style: ${style.toUpperCase()}`,
      '',
      ...papers.map((p) => {
        const statusLabel =
          p.citationStatus === 'complete'
            ? 'Citation Done'
            : `Manual Input Needed (missing: ${p.missingFields.join(', ')})`;
        const ackLabel = p.acknowledged ? 'Acknowledged by User' : 'Pending Acknowledgment';
        return [
          `Ref [n=${p.refNo}] — ${statusLabel} | ${ackLabel}`,
          p.formattedCitations[style],
          `Official URL: ${p.officialUrl}`,
          `Download URL: ${p.pdfUrl}`,
          '',
        ].join('\n');
      }),
    ];
    triggerFileDownload(
      'citeloop-verified-citations.txt',
      lines.join('\n'),
      'text/plain;charset=utf-8'
    );
  };

  return (
    <div className="mt-6 border-t border-slate-200 pt-5">
      {/* Section Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <BookOpen className="h-4 w-4 text-blue-700" aria-hidden="true" />
            <span>
              Research Papers &amp; Citation Verification ({papers.length})
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            <span>{publicationFilter || 'All publications'}</span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span className="text-emerald-700 font-sans font-medium">
              {completeCount} Citation Done
            </span>
            {needsInputCount > 0 && (
              <>
                <span aria-hidden="true" className="mx-1.5">·</span>
                <span className="text-amber-700 font-sans font-medium">
                  {needsInputCount} need manual info
                </span>
              </>
            )}
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span>
              {acknowledgedCount}/{papers.length} acknowledged
            </span>
          </p>
        </div>

        <div className="flex flex-wrap items-center gap-2">
          {/* Style switcher */}
          <div
            role="group"
            aria-label="Citation format style"
            className="flex items-center gap-0.5 rounded-lg bg-slate-100 p-0.5"
          >
            {(['ieee', 'apa', 'bibtex'] as const).map((s) => (
              <button
                key={s}
                type="button"
                onClick={() => setStyle(s)}
                className={`rounded-md px-2.5 py-1 text-[11px] font-medium uppercase transition-colors whitespace-nowrap shrink-0 cursor-pointer ${
                  style === s
                    ? 'bg-white text-slate-900 shadow-xs'
                    : 'text-slate-600 hover:text-slate-900'
                }`}
              >
                {s}
              </button>
            ))}
          </div>

          <button
            type="button"
            onClick={handleDownloadAllBibTeX}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <Download className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            <span>Export .bib</span>
          </button>

          <button
            type="button"
            onClick={handleDownloadReferenceSheet}
            className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
          >
            <FileText className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
            <span>Export Verified List</span>
          </button>
        </div>
      </div>

      {/* Paper Cards */}
      <div className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        {papers.map((paper) => {
          const isEditing = Boolean(editingIds[paper.id]);
          const draft = getDraft(paper);
          const safeOfficial = isSafeHttpUrl(paper.officialUrl)
            ? paper.officialUrl
            : undefined;
          const safePdf = isSafeHttpUrl(paper.pdfUrl) ? paper.pdfUrl : undefined;
          const isComplete = paper.citationStatus === 'complete';

          return (
            <article key={paper.id} className="p-4 sm:p-5">
              {/* Top line: Ref [n] + Publisher + Citation Status */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <span className="font-mono font-semibold text-blue-700 tabular-nums">
                    Ref [n={paper.refNo}]
                  </span>
                  <span aria-hidden="true" className="text-slate-300">·</span>
                  <span className="font-medium text-slate-700">
                    {paper.publisher}
                  </span>
                  {paper.year && (
                    <>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="font-mono tabular-nums text-slate-600">
                        {paper.year}
                      </span>
                    </>
                  )}
                  {paper.doi && (
                    <>
                      <span aria-hidden="true" className="text-slate-300">·</span>
                      <span className="font-mono text-slate-500">
                        DOI: {paper.doi}
                      </span>
                    </>
                  )}
                </div>

                <div className="flex items-center gap-1.5 font-medium">
                  {isComplete ? (
                    <span className="inline-flex items-center gap-1 text-emerald-700">
                      <CheckCircle2 className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>Citation Done · Ref [{paper.refNo}]</span>
                    </span>
                  ) : (
                    <span className="inline-flex items-center gap-1 text-amber-700">
                      <AlertTriangle className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
                      <span>
                        Manual Info Needed ({paper.missingFields.join(', ')})
                      </span>
                    </span>
                  )}
                </div>
              </div>

              {/* Paper Title & Authors */}
              <h4 className="mt-2 text-sm font-semibold text-slate-900 leading-snug">
                {safeOfficial ? (
                  <a
                    href={safeOfficial}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="hover:text-blue-700 hover:underline"
                  >
                    {paper.title}
                  </a>
                ) : (
                  paper.title
                )}
              </h4>
              <p className="mt-1 text-xs text-slate-600">
                {paper.authors.length > 0
                  ? paper.authors.join(', ')
                  : 'Authors missing — please enter manually below'}
                {paper.venue ? ` · ${paper.venue}` : ''}
              </p>

              {/* Official Link & Download Actions */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                {safeOfficial && (
                  <a
                    href={safeOfficial}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg bg-slate-900 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-slate-800 whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      Open on {paper.publisher === 'IEEE' ? 'IEEE Xplore' : paper.publisher}
                    </span>
                  </a>
                )}

                {safePdf && (
                  <a
                    href={safePdf}
                    target="_blank"
                    rel="noopener noreferrer"
                    download={paper.pdfAccess === 'direct_pdf' ? true : undefined}
                    className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 whitespace-nowrap shrink-0"
                  >
                    <Download className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>
                      {paper.pdfAccess === 'direct_pdf'
                        ? 'Download PDF'
                        : 'Download via Publisher'}
                    </span>
                  </a>
                )}

                <button
                  type="button"
                  onClick={() =>
                    triggerFileDownload(
                      `ref-${paper.refNo}.bib`,
                      paper.formattedCitations.bibtex,
                      'application/x-bibtex;charset=utf-8'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Download className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  <span>.bib</span>
                </button>

                <button
                  type="button"
                  onClick={() => handleCopyCitation(paper)}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {copiedId === paper.id ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                      <span>Copy {style.toUpperCase()}</span>
                    </>
                  )}
                </button>

                <button
                  type="button"
                  onClick={() =>
                    setEditingIds((prev) => ({ ...prev, [paper.id]: !isEditing }))
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  <Edit3 className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                  <span>{isEditing ? 'Close Editor' : 'Complete / Edit Metadata'}</span>
                </button>
              </div>

              {/* Formatted Citation Preview */}
              <div className="mt-3 rounded-lg border border-slate-200 bg-slate-50/70 px-3.5 py-2.5">
                <div className="flex items-center justify-between text-[11px] font-medium text-slate-500">
                  <span>
                    Formatted {style.toUpperCase()} Citation · Reference Number n = {paper.refNo}
                  </span>
                  <span className="font-mono tabular-nums">
                    {isComplete ? 'Verified Complete' : 'Incomplete Metadata'}
                  </span>
                </div>
                <pre className="mt-1.5 whitespace-pre-wrap font-mono text-xs leading-relaxed text-slate-800">
                  {paper.formattedCitations[style]}
                </pre>
              </div>

              {/* Manual Missing-Field Entry Form */}
              {isEditing && (
                <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/50 p-4">
                  <div className="flex items-start gap-2 text-xs text-amber-950">
                    <AlertTriangle
                      className="mt-0.5 h-4 w-4 shrink-0 text-amber-700"
                      aria-hidden="true"
                    />
                    <div>
                      <p className="font-semibold">
                        {paper.missingFields.length > 0
                          ? `Manual Citation Info Required for Ref [n=${paper.refNo}]`
                          : `Edit Citation Metadata for Ref [n=${paper.refNo}]`}
                      </p>
                      <p className="mt-0.5 text-amber-900">
                        {paper.missingFields.length > 0
                          ? `Upstream registry did not provide: ${paper.missingFields.join(
                              ', '
                            )}. Enter the missing details below to complete a plagiarism-safe citation.`
                          : 'Update any bibliographic field below and re-generate the IEEE, APA, and BibTeX citation.'}
                      </p>
                    </div>
                  </div>

                  <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
                    <label className="block text-xs">
                      <span className="font-medium text-slate-700">
                        Authors (comma-separated)
                        {paper.missingFields.includes('authors') && (
                          <span className="ml-1 text-amber-700">*required</span>
                        )}
                      </span>
                      <input
                        type="text"
                        value={draft.authors}
                        onChange={(e) => updateDraft(paper, { authors: e.target.value })}
                        placeholder="e.g. Jane Doe, John Smith"
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </label>

                    <label className="block text-xs">
                      <span className="font-medium text-slate-700">
                        Publication Year
                        {paper.missingFields.includes('year') && (
                          <span className="ml-1 text-amber-700">*required</span>
                        )}
                      </span>
                      <input
                        type="text"
                        value={draft.year}
                        onChange={(e) => updateDraft(paper, { year: e.target.value })}
                        placeholder="e.g. 2025"
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </label>

                    <label className="block text-xs sm:col-span-2">
                      <span className="font-medium text-slate-700">
                        Journal / Conference Venue
                        {paper.missingFields.includes('venue') && (
                          <span className="ml-1 text-amber-700">*required</span>
                        )}
                      </span>
                      <input
                        type="text"
                        value={draft.venue}
                        onChange={(e) => updateDraft(paper, { venue: e.target.value })}
                        placeholder="e.g. IEEE Transactions on Knowledge and Data Engineering"
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </label>

                    <label className="block text-xs">
                      <span className="font-medium text-slate-700">
                        DOI
                        {paper.missingFields.includes('doi') && (
                          <span className="ml-1 text-amber-700">*required</span>
                        )}
                      </span>
                      <input
                        type="text"
                        value={draft.doi}
                        onChange={(e) => updateDraft(paper, { doi: e.target.value })}
                        placeholder="e.g. 10.1109/ACCESS.2025.3510924"
                        className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2.5 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                      />
                    </label>

                    <div className="grid grid-cols-3 gap-2">
                      <label className="block text-xs">
                        <span className="font-medium text-slate-700">
                          Volume
                          {paper.missingFields.includes('volume') && (
                            <span className="ml-0.5 text-amber-700">*</span>
                          )}
                        </span>
                        <input
                          type="text"
                          value={draft.volume}
                          onChange={(e) => updateDraft(paper, { volume: e.target.value })}
                          placeholder="13"
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </label>

                      <label className="block text-xs">
                        <span className="font-medium text-slate-700">Issue</span>
                        <input
                          type="text"
                          value={draft.issue}
                          onChange={(e) => updateDraft(paper, { issue: e.target.value })}
                          placeholder="4"
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </label>

                      <label className="block text-xs">
                        <span className="font-medium text-slate-700">
                          Pages
                          {paper.missingFields.includes('pages') && (
                            <span className="ml-0.5 text-amber-700">*</span>
                          )}
                        </span>
                        <input
                          type="text"
                          value={draft.pages}
                          onChange={(e) => updateDraft(paper, { pages: e.target.value })}
                          placeholder="101-114"
                          className="mt-1 w-full rounded-md border border-slate-300 bg-white px-2 py-1.5 font-mono text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
                        />
                      </label>
                    </div>
                  </div>

                  <div className="mt-3 flex items-center justify-end gap-2">
                    <button
                      type="button"
                      onClick={() =>
                        setEditingIds((prev) => ({ ...prev, [paper.id]: false }))
                      }
                      className="rounded-lg border border-slate-300 bg-white px-3 py-1.5 text-xs font-medium text-slate-700 hover:bg-slate-50 cursor-pointer"
                    >
                      Cancel
                    </button>
                    <button
                      type="button"
                      onClick={() => handleSaveManualCitation(paper)}
                      className="rounded-lg bg-slate-900 px-3.5 py-1.5 text-xs font-medium text-white hover:bg-slate-800 cursor-pointer"
                    >
                      Save &amp; Finalize Citation
                    </button>
                  </div>
                </div>
              )}

              {/* Anti-Plagiarism Acknowledgment Row */}
              <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                  <input
                    type="checkbox"
                    checked={Boolean(paper.acknowledged)}
                    onChange={() => handleToggleAcknowledge(paper.id)}
                    className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                  />
                  <span>
                    Verify &amp; acknowledge proper citation for{' '}
                    <span className="font-mono font-semibold text-slate-900">
                      Ref [n={paper.refNo}]
                    </span>{' '}
                    (plagiarism-check confirmed)
                  </span>
                </label>

                {paper.acknowledged && (
                  <span className="inline-flex items-center gap-1 text-xs font-medium text-emerald-700">
                    <ShieldCheck className="h-3.5 w-3.5" aria-hidden="true" />
                    <span>Acknowledged</span>
                  </span>
                )}
              </div>
            </article>
          );
        })}
      </div>
    </div>
  );
}
