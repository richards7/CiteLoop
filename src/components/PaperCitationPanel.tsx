import { useEffect, useState } from 'react';
import {
  AlertTriangle,
  Award,
  BookOpen,
  Check,
  CheckCircle2,
  ClipboardCheck,
  Copy,
  Download,
  Edit3,
  ExternalLink,
  FileCheck2,
  FileDown,
  FileText,
  Loader2,
  ShieldCheck,
} from 'lucide-react';
import type {
  AcademicPaperRecord,
  CitationFieldName,
  CitationStyle,
  PostCitationReportResponse,
} from '../shared/types.ts';
import { recomputePaperCitation } from '../shared/citationFormatter.ts';
import { MarkdownAnswer } from './MarkdownAnswer.tsx';

interface PaperCitationPanelProps {
  question: string;
  researchSummary: string;
  demoMode: boolean;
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

function slugifyFilename(input: string): string {
  return (
    input
      .toLowerCase()
      .replace(/[^a-z0-9]+/g, '-')
      .replace(/^-+|-+$/g, '')
      .slice(0, 56) || 'paper'
  );
}

function escapeHtml(text: string): string {
  return text
    .replace(/&/g, '&amp;')
    .replace(/</g, '&lt;')
    .replace(/>/g, '&gt;')
    .replace(/"/g, '&quot;');
}

function triggerFileDownload(filename: string, content: string | Blob, mimeType?: string) {
  const blob =
    content instanceof Blob
      ? content
      : new Blob([content], { type: mimeType ?? 'text/plain;charset=utf-8' });
  const url = URL.createObjectURL(blob);
  const a = document.createElement('a');
  a.href = url;
  a.download = filename;
  document.body.appendChild(a);
  a.click();
  document.body.removeChild(a);
  window.setTimeout(() => URL.revokeObjectURL(url), 1000);
}

function buildPaperWordDocHtml(paper: AcademicPaperRecord): string {
  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>${escapeHtml(paper.title)}</title>
<style>
  body { font-family: Calibri, Arial, sans-serif; color: #1e293b; line-height: 1.5; max-width: 780px; margin: 24px auto; }
  h1 { font-size: 20px; color: #0f172a; margin-bottom: 6px; }
  .meta { font-size: 13px; color: #475569; margin-bottom: 16px; }
  h2 { font-size: 14px; color: #0f172a; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin-top: 20px; }
  pre { background: #f8fafc; border: 1px solid #cbd5e1; padding: 10px; font-family: Consolas, monospace; font-size: 12px; white-space: pre-wrap; }
  table { width: 100%; border-collapse: collapse; margin-top: 8px; font-size: 13px; }
  td { border: 1px solid #cbd5e1; padding: 6px 8px; vertical-align: top; }
  td.label { font-weight: bold; width: 170px; background: #f8fafc; }
</style>
</head>
<body>
  <h1>Ref [n=${paper.refNo}]: ${escapeHtml(paper.title)}</h1>
  <div class="meta">Downloaded via CiteLoop Research Agent · ${escapeHtml(paper.publisher)} (${escapeHtml(paper.year || 'Year Pending')})</div>
  <h2>Bibliographic Details</h2>
  <table>
    <tr><td class="label">Authors</td><td>${escapeHtml(paper.authors.join(', ') || 'Pending manual entry')}</td></tr>
    <tr><td class="label">Publication / Venue</td><td>${escapeHtml(paper.venue || 'Pending manual entry')}</td></tr>
    <tr><td class="label">Publisher</td><td>${escapeHtml(paper.publisher)}</td></tr>
    <tr><td class="label">Year</td><td>${escapeHtml(paper.year || 'Pending')}</td></tr>
    <tr><td class="label">Volume / Issue / Pages</td><td>Vol. ${escapeHtml(paper.volume || '—')}, No. ${escapeHtml(paper.issue || '—')}, pp. ${escapeHtml(paper.pages || '—')}</td></tr>
    <tr><td class="label">DOI</td><td>${escapeHtml(paper.doi || 'Pending')}</td></tr>
    <tr><td class="label">Official Link</td><td><a href="${escapeHtml(paper.officialUrl)}">${escapeHtml(paper.officialUrl)}</a></td></tr>
    <tr><td class="label">Publisher PDF Link</td><td><a href="${escapeHtml(paper.pdfUrl)}">${escapeHtml(paper.pdfUrl)}</a></td></tr>
  </table>
  <h2>Abstract / Summary</h2>
  <p>${escapeHtml(paper.abstract || 'Open the official publisher link above to access the full publisher PDF text.')}</p>
  <h2>IEEE Citation</h2>
  <pre>${escapeHtml(paper.formattedCitations.ieee)}</pre>
  <h2>APA Citation</h2>
  <pre>${escapeHtml(paper.formattedCitations.apa)}</pre>
  <h2>BibTeX</h2>
  <pre>${escapeHtml(paper.formattedCitations.bibtex)}</pre>
</body>
</html>`;
}

function buildFinalReportMarkdown(report: PostCitationReportResponse): string {
  const bibLines = report.papers
    .map(
      (p) =>
        `### Ref [n=${p.refNo}] — ${p.title}\n- **Status:** Citation Done & User Verified\n- **Citation (${report.citationStyle.toUpperCase()}):** ${p.formattedCitations[report.citationStyle]}\n- **Official URL:** ${p.officialUrl}\n- **Download URL:** ${p.pdfUrl}${
          p.manuallyCompletedFields && p.manuallyCompletedFields.length > 0
            ? `\n- **Manually Completed Fields:** ${p.manuallyCompletedFields.join(', ')}`
            : ''
        }`
    )
    .join('\n\n');

  return [
    `# CiteLoop Verified Post-Citation Research Report`,
    '',
    `- **Report ID:** ${report.reportId}`,
    `- **Certificate ID:** ${report.plagiarismCertificate.certificateId}`,
    `- **Generated At:** ${report.generatedAt}`,
    `- **Filed By:** ${report.filedBy}`,
    report.sectionContext ? `- **Document / Section:** ${report.sectionContext}` : '',
    `- **Research Query:** ${report.question}`,
    `- **Publication Filter:** ${report.publication || 'All Publications'}`,
    `- **Citation Style:** ${report.citationStyle.toUpperCase()}`,
    `- **Plagiarism Compliance:** ${report.plagiarismCertificate.complianceNote}`,
    '',
    '---',
    '',
    report.reportMarkdown,
    '',
    '---',
    '',
    `## Verified Reference Registry (${report.papers.length} Cited Papers)`,
    '',
    bibLines,
  ]
    .filter(Boolean)
    .join('\n');
}

function buildFinalReportWordHtml(report: PostCitationReportResponse): string {
  const rows = report.papers
    .map(
      (p) => `<tr>
        <td>Ref [${p.refNo}]</td>
        <td><strong>${escapeHtml(p.title)}</strong><br/>${escapeHtml(p.authors.join(', '))} (${escapeHtml(p.year)})</td>
        <td>${escapeHtml(p.formattedCitations[report.citationStyle])}</td>
        <td>${escapeHtml(
          p.manuallyCompletedFields && p.manuallyCompletedFields.length > 0
            ? p.manuallyCompletedFields.join(', ')
            : 'Auto-verified'
        )}</td>
        <td>Verified &amp; Acknowledged</td>
      </tr>`
    )
    .join('');

  return `<!DOCTYPE html>
<html>
<head>
<meta charset="utf-8" />
<title>CiteLoop Post-Citation Report ${escapeHtml(report.reportId)}</title>
<style>
  body { font-family: Calibri, Arial, sans-serif; color: #0f172a; line-height: 1.55; max-width: 820px; margin: 24px auto; }
  h1 { font-size: 22px; margin-bottom: 4px; }
  .cert { background: #ecfdf5; border: 1px solid #6ee7b7; padding: 12px 14px; margin: 14px 0; font-size: 13px; }
  h2 { font-size: 16px; border-bottom: 1px solid #cbd5e1; padding-bottom: 4px; margin-top: 22px; }
  pre { background: #f8fafc; border: 1px solid #cbd5e1; padding: 12px; white-space: pre-wrap; font-family: Calibri, Arial, sans-serif; font-size: 13px; }
  table { width: 100%; border-collapse: collapse; margin-top: 10px; font-size: 12px; }
  th, td { border: 1px solid #cbd5e1; padding: 6px 8px; text-align: left; vertical-align: top; }
  th { background: #f1f5f9; }
</style>
</head>
<body>
  <h1>CiteLoop Post-Citation Research Report</h1>
  <div>Report ID: <strong>${escapeHtml(report.reportId)}</strong> · Generated: ${escapeHtml(report.generatedAt)}</div>
  <div class="cert">
    <strong>Plagiarism Verification Certificate (${escapeHtml(report.plagiarismCertificate.certificateId)})</strong><br/>
    Filed By: ${escapeHtml(report.filedBy)}${report.sectionContext ? ` · Section: ${escapeHtml(report.sectionContext)}` : ''}<br/>
    ${escapeHtml(report.plagiarismCertificate.complianceNote)}
  </div>
  <h2>Research Query</h2>
  <p>${escapeHtml(report.question)}</p>
  <h2>Post-Citation Report Synthesis</h2>
  <pre>${escapeHtml(report.reportMarkdown)}</pre>
  <h2>Verified Reference Audit Table (${report.citationStyle.toUpperCase()})</h2>
  <table>
    <thead>
      <tr><th>Ref #</th><th>Paper</th><th>Formatted Citation</th><th>Manual Fields</th><th>Status</th></tr>
    </thead>
    <tbody>${rows}</tbody>
  </table>
</body>
</html>`;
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
  question,
  researchSummary,
  demoMode,
  papers,
  publicationFilter,
  onUpdatePapers,
}: PaperCitationPanelProps) {
  const [style, setStyle] = useState<CitationStyle>('ieee');
  const [selectedIds, setSelectedIds] = useState<Record<string, boolean>>({});
  const [editingIds, setEditingIds] = useState<Record<string, boolean>>({});
  const [drafts, setDrafts] = useState<Record<string, DraftFields>>({});
  const [copiedId, setCopiedId] = useState<string | null>(null);
  const [downloadingId, setDownloadingId] = useState<string | null>(null);
  const [downloadNotices, setDownloadNotices] = useState<
    Record<string, { type: 'pdf' | 'dossier'; message: string }>
  >({});

  // Manual citation filing details filled by the user before proceeding
  const [filedBy, setFiledBy] = useState<string>('');
  const [sectionContext, setSectionContext] = useState<string>('');

  // Post-citation report state
  const [isGeneratingReport, setIsGeneratingReport] = useState(false);
  const [reportError, setReportError] = useState<string | null>(null);
  const [finalReport, setFinalReport] = useState<PostCitationReportResponse | null>(null);
  const [copiedReport, setCopiedReport] = useState(false);

  // Sync defaults when a new set of papers arrives
  useEffect(() => {
    const nextSelected: Record<string, boolean> = {};
    const nextEditing: Record<string, boolean> = {};
    for (const p of papers) {
      nextSelected[p.id] = true;
      if (p.citationStatus === 'needs_manual_input') {
        nextEditing[p.id] = true;
      }
    }
    setSelectedIds(nextSelected);
    setEditingIds(nextEditing);
    setFinalReport(null);
    setReportError(null);
  }, [papers.map((p) => p.id).join('|')]);

  if (papers.length === 0) return null;

  const selectedPapers = papers.filter((p) => selectedIds[p.id] !== false);
  const completeSelectedCount = selectedPapers.filter(
    (p) => p.citationStatus === 'complete'
  ).length;
  const incompleteSelectedPapers = selectedPapers.filter(
    (p) => p.citationStatus !== 'complete'
  );
  const unacknowledgedSelectedPapers = selectedPapers.filter((p) => !p.acknowledged);

  const canProceedToReport =
    selectedPapers.length > 0 &&
    incompleteSelectedPapers.length === 0 &&
    unacknowledgedSelectedPapers.length === 0 &&
    filedBy.trim().length > 0;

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
    const previouslyMissing = new Set<CitationFieldName>(paper.missingFields);
    const nextAuthors = draft.authors
      .split(',')
      .map((a) => a.trim())
      .filter(Boolean);

    const updatedBase: AcademicPaperRecord = {
      ...paper,
      authors: nextAuthors,
      year: draft.year.trim(),
      venue: draft.venue.trim(),
      doi: draft.doi.trim(),
      volume: draft.volume.trim(),
      issue: draft.issue.trim(),
      pages: draft.pages.trim(),
    };

    const recomputed = recomputePaperCitation(updatedBase);
    const newlyCompleted = Array.from(previouslyMissing).filter(
      (field) => !recomputed.missingFields.includes(field)
    );
    const mergedCompleted = Array.from(
      new Set([...(paper.manuallyCompletedFields ?? []), ...newlyCompleted])
    );

    const finalPaper: AcademicPaperRecord = {
      ...recomputed,
      manuallyCompletedFields: mergedCompleted,
    };

    onUpdatePapers(papers.map((p) => (p.id === paper.id ? finalPaper : p)));
    if (finalPaper.citationStatus === 'complete') {
      setEditingIds((prev) => ({ ...prev, [paper.id]: false }));
    }
  };

  const handleToggleSelectPaper = (paperId: string) => {
    setSelectedIds((prev) => ({
      ...prev,
      [paperId]: prev[paperId] === false ? true : false,
    }));
  };

  const handleToggleAcknowledge = (paperId: string) => {
    onUpdatePapers(
      papers.map((p) =>
        p.id === paperId ? { ...p, acknowledged: !p.acknowledged } : p
      )
    );
  };

  const handleAcknowledgeAllComplete = () => {
    onUpdatePapers(
      papers.map((p) =>
        selectedIds[p.id] !== false && p.citationStatus === 'complete'
          ? { ...p, acknowledged: true }
          : p
      )
    );
  };

  const handleDownloadPaperToSystem = async (paper: AcademicPaperRecord) => {
    setDownloadingId(paper.id);
    const slug = slugifyFilename(paper.title);
    const baseName = `${paper.publisher.replace(/[^a-z0-9]/gi, '') || 'Paper'}-Ref-${paper.refNo}-${slug}`;

    try {
      // Attempt direct server-proxied PDF download first
      if (isSafeHttpUrl(paper.pdfUrl)) {
        const res = await fetch(
          `/api/papers/download?url=${encodeURIComponent(paper.pdfUrl)}&filename=${encodeURIComponent(
            `${baseName}.pdf`
          )}`
        );
        if (res.ok && (res.headers.get('content-type') || '').includes('application/pdf')) {
          const blob = await res.blob();
          triggerFileDownload(`${baseName}.pdf`, blob);
          setDownloadNotices((prev) => ({
            ...prev,
            [paper.id]: {
              type: 'pdf',
              message: `Downloaded PDF "${baseName}.pdf" directly to your system.`,
            },
          }));
          return;
        }
      }

      // If publisher requires institutional login (e.g. IEEE Xplore paywall), save a complete local Word dossier
      const docHtml = buildPaperWordDocHtml(paper);
      triggerFileDownload(`${baseName}.doc`, docHtml, 'application/msword;charset=utf-8');
      setDownloadNotices((prev) => ({
        ...prev,
        [paper.id]: {
          type: 'dossier',
          message: `Saved local paper dossier "${baseName}.doc" to your system (publisher restricts direct PDF scraping; use "Open Publisher PDF" for institutional IEEE PDF access).`,
        },
      }));
    } catch {
      const docHtml = buildPaperWordDocHtml(paper);
      triggerFileDownload(`${baseName}.doc`, docHtml, 'application/msword;charset=utf-8');
      setDownloadNotices((prev) => ({
        ...prev,
        [paper.id]: {
          type: 'dossier',
          message: `Saved local paper dossier "${baseName}.doc" to your system.`,
        },
      }));
    } finally {
      setDownloadingId(null);
    }
  };

  const handleGeneratePostCitationReport = async () => {
    if (!canProceedToReport) return;
    setIsGeneratingReport(true);
    setReportError(null);

    try {
      const res = await fetch('/api/citations/report', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          question,
          publication: publicationFilter,
          citationStyle: style,
          filedBy: filedBy.trim(),
          sectionContext: sectionContext.trim(),
          researchSummary,
          papers: selectedPapers,
          demoMode,
        }),
      });

      const data = (await res.json()) as PostCitationReportResponse & { error?: string };
      if (!res.ok) {
        throw new Error(data.error || `Failed to generate post-citation report (HTTP ${res.status})`);
      }

      setFinalReport(data);
    } catch (err) {
      setReportError(
        err instanceof Error ? err.message : 'Unable to generate post-citation report.'
      );
    } finally {
      setIsGeneratingReport(false);
    }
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

  const handleCopyFinalReport = async () => {
    if (!finalReport) return;
    try {
      await navigator.clipboard.writeText(buildFinalReportMarkdown(finalReport));
      setCopiedReport(true);
      window.setTimeout(() => setCopiedReport(false), 1800);
    } catch {
      // ignore clipboard restriction
    }
  };

  const handleDownloadAllBibTeX = () => {
    const bib = selectedPapers.map((p) => p.formattedCitations.bibtex).join('\n\n');
    triggerFileDownload('citeloop-references.bib', bib, 'application/x-bibtex;charset=utf-8');
  };

  return (
    <div className="mt-6 border-t border-slate-200 pt-5">
      {/* Section Header */}
      <div className="flex flex-wrap items-start justify-between gap-3">
        <div>
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <BookOpen className="h-4 w-4 text-blue-700" aria-hidden="true" />
            <span>
              Research Papers, System Download &amp; Citation Filing ({papers.length})
            </span>
          </div>
          <p className="mt-1 text-xs text-slate-500 font-mono tabular-nums">
            <span>{publicationFilter || 'All publications'}</span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span>{selectedPapers.length} selected</span>
            <span aria-hidden="true" className="mx-1.5">·</span>
            <span className="text-emerald-700 font-sans font-medium">
              {completeSelectedCount}/{selectedPapers.length} metadata complete
            </span>
            {incompleteSelectedPapers.length > 0 && (
              <>
                <span aria-hidden="true" className="mx-1.5">·</span>
                <span className="text-amber-700 font-sans font-medium">
                  {incompleteSelectedPapers.length} require manual entry
                </span>
              </>
            )}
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
        </div>
      </div>

      {/* Agent Guided Prompt Banner: Ask user to manually fill details to proceed */}
      <div className="mt-4 rounded-xl border border-blue-200 bg-blue-50/60 p-4">
        <div className="flex items-start gap-2.5">
          <ClipboardCheck
            className="mt-0.5 h-4 w-4 shrink-0 text-blue-700"
            aria-hidden="true"
          />
          <div className="min-w-0 flex-1 text-xs text-slate-800">
            <p className="font-semibold text-slate-900">
              Agent Action Required — Manual Citation Details Needed to Proceed
            </p>
            <p className="mt-1 leading-relaxed text-slate-700">
              1) Download any paper directly to your system using <strong>Download Doc to System</strong>.{' '}
              2) Select the papers you want to cite, manually fill any missing fields (volume, pages, DOI, venue, authors, or year), and enter your <strong>Researcher Name</strong> below.{' '}
              3) Click <strong>Complete Citation &amp; Generate Post-Citation Report</strong> to receive your verified report and plagiarism certificate.
            </p>
          </div>
        </div>
      </div>

      {/* Paper Cards */}
      <div className="mt-4 divide-y divide-slate-200 rounded-xl border border-slate-200 bg-white">
        {papers.map((paper) => {
          const isSelected = selectedIds[paper.id] !== false;
          const isEditing = Boolean(editingIds[paper.id]);
          const draft = getDraft(paper);
          const safeOfficial = isSafeHttpUrl(paper.officialUrl)
            ? paper.officialUrl
            : undefined;
          const safePdf = isSafeHttpUrl(paper.pdfUrl) ? paper.pdfUrl : undefined;
          const isComplete = paper.citationStatus === 'complete';
          const notice = downloadNotices[paper.id];

          return (
            <article
              key={paper.id}
              className={`p-4 sm:p-5 transition-colors ${
                isSelected ? 'bg-white' : 'bg-slate-50/70 opacity-75'
              }`}
            >
              {/* Top line: Include toggle + Ref [n] + Publisher + Citation Status */}
              <div className="flex flex-wrap items-center justify-between gap-2 text-xs">
                <div className="flex flex-wrap items-center gap-x-2 gap-y-0.5">
                  <label className="inline-flex items-center gap-1.5 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={isSelected}
                      onChange={() => handleToggleSelectPaper(paper.id)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-blue-600 focus:ring-blue-600"
                    />
                    <span className="font-mono font-semibold text-blue-700 tabular-nums">
                      Ref [n={paper.refNo}]
                    </span>
                  </label>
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
                      <span>Citation Ready · Ref [{paper.refNo}]</span>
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

              {/* Official Link & Download-to-System Actions */}
              <div className="mt-3 flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  disabled={downloadingId === paper.id}
                  onClick={() => handleDownloadPaperToSystem(paper)}
                  className="inline-flex items-center gap-1.5 rounded-lg bg-blue-600 px-3 py-1.5 text-xs font-medium text-white transition-colors hover:bg-blue-700 disabled:opacity-60 whitespace-nowrap shrink-0 cursor-pointer"
                >
                  {downloadingId === paper.id ? (
                    <>
                      <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                      <span>Downloading...</span>
                    </>
                  ) : (
                    <>
                      <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>
                        {paper.pdfAccess === 'direct_pdf'
                          ? 'Download PDF to System'
                          : 'Download Doc to System'}
                      </span>
                    </>
                  )}
                </button>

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

                {safePdf && safePdf !== safeOfficial && (
                  <a
                    href={safePdf}
                    target="_blank"
                    rel="noopener noreferrer"
                    className="inline-flex items-center gap-1.5 rounded-lg border border-slate-200 bg-white px-2.5 py-1.5 text-xs font-medium text-slate-700 transition-colors hover:bg-slate-50 whitespace-nowrap shrink-0"
                  >
                    <ExternalLink className="h-3.5 w-3.5 text-slate-500" aria-hidden="true" />
                    <span>Publisher PDF</span>
                  </a>
                )}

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
                  <span>{isEditing ? 'Hide Form' : 'Fill / Edit Citation Details'}</span>
                </button>
              </div>

              {/* System Download Feedback */}
              {notice && (
                <div
                  className={`mt-2.5 rounded-lg border px-3 py-2 text-xs ${
                    notice.type === 'pdf'
                      ? 'border-emerald-200 bg-emerald-50 text-emerald-900'
                      : 'border-blue-200 bg-blue-50/70 text-blue-900'
                  }`}
                >
                  {notice.message}
                </div>
              )}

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
                          : `Review / Edit Citation Metadata for Ref [n=${paper.refNo}]`}
                      </p>
                      <p className="mt-0.5 text-amber-900">
                        {paper.missingFields.length > 0
                          ? `Please enter the missing fields (${paper.missingFields.join(
                              ', '
                            )}) below to proceed with plagiarism-free citation filing.`
                          : 'Update any bibliographic field below and save to refresh IEEE, APA, and BibTeX citations.'}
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
                      Save Manual Details
                    </button>
                  </div>
                </div>
              )}

              {/* Anti-Plagiarism Acknowledgment Row */}
              {isSelected && (
                <div className="mt-3 flex flex-wrap items-center justify-between gap-2 border-t border-slate-100 pt-3">
                  <label className="inline-flex items-center gap-2 text-xs text-slate-700 cursor-pointer select-none">
                    <input
                      type="checkbox"
                      checked={Boolean(paper.acknowledged)}
                      onChange={() => handleToggleAcknowledge(paper.id)}
                      className="h-3.5 w-3.5 rounded border-slate-300 text-emerald-700 focus:ring-emerald-600"
                    />
                    <span>
                      Verify &amp; acknowledge citation for{' '}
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
              )}
            </article>
          );
        })}
      </div>

      {/* Step 2 & 3: Manual Citation Filing Details & Final Report Trigger */}
      <div className="mt-5 rounded-xl border border-slate-200 bg-slate-50/70 p-4 sm:p-5">
        <div className="flex flex-wrap items-center justify-between gap-2">
          <div className="flex items-center gap-2 text-xs font-semibold text-slate-900">
            <FileCheck2 className="h-4 w-4 text-blue-700" aria-hidden="true" />
            <span>Complete Citation Filing &amp; Generate Post-Citation Report</span>
          </div>
          {completeSelectedCount > 0 && unacknowledgedSelectedPapers.length > 0 && (
            <button
              type="button"
              onClick={handleAcknowledgeAllComplete}
              className="text-xs font-medium text-blue-700 hover:underline cursor-pointer"
            >
              Acknowledge all complete papers ({completeSelectedCount})
            </button>
          )}
        </div>

        <p className="mt-1.5 text-xs text-slate-600">
          Enter your filing details below. Once all selected papers have complete bibliographic metadata and user acknowledgment, CiteLoop will lock the citations and generate your verified post-citation report.
        </p>

        <div className="mt-3 grid grid-cols-1 gap-3 sm:grid-cols-2">
          <label className="block text-xs">
            <span className="font-medium text-slate-700">
              Researcher / Author Name <span className="text-amber-700">*required to proceed</span>
            </span>
            <input
              type="text"
              value={filedBy}
              onChange={(e) => setFiledBy(e.target.value)}
              placeholder="e.g. Aashish Richard"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </label>

          <label className="block text-xs">
            <span className="font-medium text-slate-700">
              Paper / Section Context (optional)
            </span>
            <input
              type="text"
              value={sectionContext}
              onChange={(e) => setSectionContext(e.target.value)}
              placeholder="e.g. Literature Review — Section II (LLM Survey)"
              className="mt-1 w-full rounded-lg border border-slate-300 bg-white px-3 py-2 text-xs text-slate-900 focus:border-blue-600 focus:outline-none"
            />
          </label>
        </div>

        {/* Remaining Requirements Checklist */}
        {!canProceedToReport && (
          <div className="mt-3 rounded-lg border border-amber-200 bg-amber-50/70 px-3.5 py-2.5 text-xs text-amber-950">
            <div className="font-semibold">Complete these manual steps to unlock the Post-Citation Report:</div>
            <ul className="mt-1 list-disc space-y-0.5 pl-4 text-amber-900">
              {selectedPapers.length === 0 && (
                <li>Select at least one paper using the Ref [n] checkbox above.</li>
              )}
              {incompleteSelectedPapers.map((p) => (
                <li key={p.id}>
                  Fill missing fields for <strong>Ref [n={p.refNo}]</strong>:{' '}
                  <span className="font-mono">{p.missingFields.join(', ')}</span> (click &ldquo;Save Manual Details&rdquo;).
                </li>
              ))}
              {unacknowledgedSelectedPapers.length > 0 && (
                <li>
                  Check the plagiarism-verification acknowledgment box for{' '}
                  {unacknowledgedSelectedPapers.map((p) => `Ref [n=${p.refNo}]`).join(', ')}.
                </li>
              )}
              {filedBy.trim().length === 0 && (
                <li>Enter your Researcher / Author Name above.</li>
              )}
            </ul>
          </div>
        )}

        {reportError && (
          <div className="mt-3 rounded-lg border border-red-200 bg-red-50 px-3.5 py-2.5 text-xs text-red-900">
            {reportError}
          </div>
        )}

        <div className="mt-4 flex flex-wrap items-center justify-between gap-3">
          <span className="text-xs text-slate-500 font-mono tabular-nums">
            Ready: {completeSelectedCount - unacknowledgedSelectedPapers.filter((p) => p.citationStatus === 'complete').length}/{selectedPapers.length} papers verified · Style: {style.toUpperCase()}
          </span>

          <button
            type="button"
            disabled={!canProceedToReport || isGeneratingReport}
            onClick={handleGeneratePostCitationReport}
            className="inline-flex items-center gap-2 rounded-lg bg-emerald-700 px-4 py-2 text-xs font-semibold text-white transition-colors hover:bg-emerald-800 disabled:bg-slate-300 disabled:text-slate-500 cursor-pointer"
          >
            {isGeneratingReport ? (
              <>
                <Loader2 className="h-3.5 w-3.5 animate-spin" aria-hidden="true" />
                <span>Generating Post-Citation Report...</span>
              </>
            ) : (
              <>
                <Award className="h-3.5 w-3.5" aria-hidden="true" />
                <span>Complete Citation &amp; Generate Post-Citation Report</span>
              </>
            )}
          </button>
        </div>
      </div>

      {/* Post-Citation Report & Verification Certificate (shown after citation is done!) */}
      {finalReport && (
        <section
          aria-label="Verified Post-Citation Research Report"
          className="mt-6 rounded-xl border border-emerald-200 bg-white shadow-xs"
        >
          {/* Certificate Header */}
          <div className="border-b border-emerald-200 bg-emerald-50/70 px-5 py-4">
            <div className="flex flex-wrap items-start justify-between gap-3">
              <div>
                <div className="flex items-center gap-2 text-sm font-semibold text-emerald-950">
                  <ShieldCheck className="h-4 w-4 text-emerald-700" aria-hidden="true" />
                  <span>Citation Done — Verified Post-Citation Report</span>
                </div>
                <p className="mt-1 text-xs text-emerald-900">
                  {finalReport.plagiarismCertificate.complianceNote}
                </p>
                <div className="mt-2 flex flex-wrap items-center gap-x-3 gap-y-1 font-mono text-[11px] text-emerald-800 tabular-nums">
                  <span>Report ID: {finalReport.reportId}</span>
                  <span>·</span>
                  <span>Cert: {finalReport.plagiarismCertificate.certificateId}</span>
                  <span>·</span>
                  <span>Filed by: {finalReport.filedBy}</span>
                  {finalReport.sectionContext && (
                    <>
                      <span>·</span>
                      <span>Section: {finalReport.sectionContext}</span>
                    </>
                  )}
                </div>
              </div>

              <div className="flex flex-wrap items-center gap-2">
                <button
                  type="button"
                  onClick={() =>
                    triggerFileDownload(
                      `CiteLoop-Report-${finalReport.reportId}.doc`,
                      buildFinalReportWordHtml(finalReport),
                      'application/msword;charset=utf-8'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg bg-emerald-700 px-3 py-1.5 text-xs font-medium text-white hover:bg-emerald-800 cursor-pointer"
                >
                  <FileDown className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>Download Report (.doc)</span>
                </button>

                <button
                  type="button"
                  onClick={() =>
                    triggerFileDownload(
                      `CiteLoop-Report-${finalReport.reportId}.md`,
                      buildFinalReportMarkdown(finalReport),
                      'text/markdown;charset=utf-8'
                    )
                  }
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-50 cursor-pointer"
                >
                  <FileText className="h-3.5 w-3.5" aria-hidden="true" />
                  <span>.md</span>
                </button>

                <button
                  type="button"
                  onClick={handleCopyFinalReport}
                  className="inline-flex items-center gap-1.5 rounded-lg border border-emerald-300 bg-white px-2.5 py-1.5 text-xs font-medium text-emerald-900 hover:bg-emerald-50 cursor-pointer"
                >
                  {copiedReport ? (
                    <>
                      <Check className="h-3.5 w-3.5 text-emerald-700" aria-hidden="true" />
                      <span>Copied</span>
                    </>
                  ) : (
                    <>
                      <Copy className="h-3.5 w-3.5" aria-hidden="true" />
                      <span>Copy</span>
                    </>
                  )}
                </button>
              </div>
            </div>
          </div>

          {/* Synthesized Post-Citation Report Content */}
          <div className="px-5 py-5">
            <MarkdownAnswer
              content={finalReport.reportMarkdown}
              citations={finalReport.papers.map((p) => ({
                index: p.refNo,
                url: p.officialUrl,
                title: p.title,
                domain: p.publisher,
                excerpt: p.abstract,
              }))}
              onSelectCitation={() => {}}
            />

            {/* Verified Reference Audit Table */}
            <div className="mt-6 border-t border-slate-200 pt-4">
              <h4 className="text-xs font-semibold text-slate-900">
                Finalized Citation Audit &amp; Bibliography ({finalReport.citationStyle.toUpperCase()})
              </h4>
              <div className="mt-3 overflow-x-auto rounded-lg border border-slate-200">
                <table className="w-full text-left text-xs">
                  <thead className="bg-slate-50 text-[11px] font-semibold text-slate-600">
                    <tr>
                      <th className="px-3 py-2">Ref #</th>
                      <th className="px-3 py-2">Verified Citation</th>
                      <th className="px-3 py-2">Manual Fields Completed</th>
                      <th className="px-3 py-2">Status</th>
                    </tr>
                  </thead>
                  <tbody className="divide-y divide-slate-200">
                    {finalReport.papers.map((p) => (
                      <tr key={p.id} className="align-top">
                        <td className="px-3 py-2.5 font-mono font-semibold text-blue-700 whitespace-nowrap">
                          Ref [{p.refNo}]
                        </td>
                        <td className="px-3 py-2.5">
                          <div className="font-mono text-[11px] leading-relaxed text-slate-800 whitespace-pre-wrap">
                            {p.formattedCitations[finalReport.citationStyle]}
                          </div>
                        </td>
                        <td className="px-3 py-2.5 font-mono text-[11px] text-slate-600 whitespace-nowrap">
                          {p.manuallyCompletedFields && p.manuallyCompletedFields.length > 0
                            ? p.manuallyCompletedFields.join(', ')
                            : 'Auto-verified'}
                        </td>
                        <td className="px-3 py-2.5 whitespace-nowrap">
                          <span className="inline-flex items-center gap-1 font-medium text-emerald-700">
                            <CheckCircle2 className="h-3.5 w-3.5" aria-hidden="true" />
                            <span>Citation Done</span>
                          </span>
                        </td>
                      </tr>
                    ))}
                  </tbody>
                </table>
              </div>
            </div>
          </div>
        </section>
      )}
    </div>
  );
}
