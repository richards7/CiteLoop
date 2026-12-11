import crypto from 'node:crypto';
import { ThinkingLevel } from '@google/genai';
import type {
  AcademicPaperRecord,
  CitationStyle,
  PostCitationReportRequest,
  PostCitationReportResponse,
} from '../shared/types.ts';
import { recomputePaperCitation } from '../shared/citationFormatter.ts';
import {
  generateContentWithRetry,
  getDefaultGeminiModel,
  isGeminiConfigured,
  type RetryOptions,
} from './agent/geminiClient.ts';

function buildDeterministicDemoReport(
  question: string,
  filedBy: string,
  sectionContext: string,
  citationStyle: CitationStyle,
  papers: AcademicPaperRecord[]
): string {
  const bullets = papers
    .map(
      (p) =>
        `- **Ref [${p.refNo}] — ${p.title}** (${p.publisher}, ${p.year}): Authored by ${p.authors.join(', ')} in *${p.venue}* (DOI: \`${p.doi}\`). ${p.abstract || 'Verified scholarly source included in this citation package.'}`
    )
    .join('\n');

  const inlineUsage = papers
    .map(
      (p) =>
        `- Cite as **${citationStyle === 'apa' ? `(${p.authors[0]?.split(' ').pop() || 'Author'}, ${p.year})` : `[${p.refNo}]`}** when referencing findings from *"${p.title}"*.`
    )
    .join('\n');

  return [
    `### Executive Post-Citation Research Report`,
    '',
    `This verified research report synthesizes **${papers.length} completed and acknowledged scholarly reference(s)** filed by **${filedBy}**${sectionContext ? ` for *${sectionContext}*` : ''} regarding: **"${question}"**.`,
    '',
    `### Verified Key Findings by Cited Paper`,
    bullets,
    '',
    `### Recommended In-Text Citation Placement (${citationStyle.toUpperCase()})`,
    inlineUsage,
    '',
    `### Plagiarism-Prevention & Attribution Summary`,
    `All ${papers.length} reference(s) passed bibliographic completeness validation (authors, year, venue, DOI, volume, and pages) and explicit user acknowledgment before report compilation.`,
  ].join('\n');
}

export async function generatePostCitationReport(
  input: PostCitationReportRequest,
  retryOpts?: RetryOptions
): Promise<PostCitationReportResponse> {
  const question = (input.question ?? '').trim();
  if (!question) {
    throw new Error('Research question is required to generate a post-citation report.');
  }

  const filedBy = (input.filedBy ?? '').trim();
  if (!filedBy) {
    throw new Error('Please enter your Name / Researcher ID to file the citation and generate the report.');
  }

  const rawPapers = Array.isArray(input.papers) ? input.papers : [];
  if (rawPapers.length === 0) {
    throw new Error('At least one verified paper is required to generate a post-citation report.');
  }

  const citationStyle: CitationStyle =
    input.citationStyle === 'apa' || input.citationStyle === 'bibtex'
      ? input.citationStyle
      : 'ieee';
  const sectionContext = (input.sectionContext ?? '').trim().slice(0, 200);

  // Recompute and validate every paper strictly on the server
  const validatedPapers: AcademicPaperRecord[] = [];
  const incompleteErrors: string[] = [];

  rawPapers.forEach((rawPaper, idx) => {
    const recomputed = recomputePaperCitation({
      ...rawPaper,
      refNo: rawPaper.refNo || idx + 1,
    });
    if (recomputed.missingFields.length > 0) {
      incompleteErrors.push(
        `Ref [n=${recomputed.refNo}] is missing required fields: ${recomputed.missingFields.join(', ')}`
      );
    }
    if (!recomputed.acknowledged) {
      incompleteErrors.push(
        `Ref [n=${recomputed.refNo}] has not been acknowledged for plagiarism verification`
      );
    }
    validatedPapers.push(recomputed);
  });

  if (incompleteErrors.length > 0) {
    const err = new Error(
      `Cannot generate post-citation report until manual citation filing is complete: ${incompleteErrors.join('; ')}.`
    ) as Error & { statusCode?: number };
    err.statusCode = 400;
    throw err;
  }

  const nowIso = new Date().toISOString();
  const reportId = `RPT-${crypto.randomBytes(4).toString('hex').toUpperCase()}`;
  const certificateId = `CERT-${crypto.randomBytes(5).toString('hex').toUpperCase()}`;

  const manuallyCompletedCount = validatedPapers.reduce(
    (sum, p) => sum + (p.manuallyCompletedFields?.length ?? 0),
    0
  );

  let reportMarkdown = '';
  let modelUsed = getDefaultGeminiModel();

  if (input.demoMode) {
    modelUsed = 'offline-demo-replay';
    reportMarkdown = buildDeterministicDemoReport(
      question,
      filedBy,
      sectionContext,
      citationStyle,
      validatedPapers
    );
  } else {
    if (!isGeminiConfigured() && !retryOpts?.invoker) {
      throw new Error(
        'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets.'
      );
    }

    const paperDossier = validatedPapers
      .map((p) =>
        [
          `Ref [n=${p.refNo}]`,
          `Title: ${p.title}`,
          `Authors: ${p.authors.join(', ')}`,
          `Year: ${p.year}`,
          `Venue: ${p.venue}`,
          `Publisher: ${p.publisher}`,
          `DOI: ${p.doi}`,
          `Volume/Issue/Pages: vol. ${p.volume}${p.issue ? `, no. ${p.issue}` : ''}, pp. ${p.pages}`,
          `Official URL: ${p.officialUrl}`,
          `Abstract/Notes: ${p.abstract || 'N/A'}`,
          `Formatted ${citationStyle.toUpperCase()}: ${p.formattedCitations[citationStyle]}`,
        ].join('\n')
      )
      .join('\n\n---\n\n');

    const promptText = [
      `Research Topic / Query: ${question}`,
      `Publication Focus: ${input.publication || 'All Scholarly Publications'}`,
      `Filed By: ${filedBy}`,
      sectionContext ? `Target Paper / Section Context: ${sectionContext}` : '',
      `Citation Style: ${citationStyle.toUpperCase()}`,
      input.researchSummary
        ? `\nInitial Research Findings:\n${input.researchSummary.slice(0, 2000)}`
        : '',
      `\nFinalized & Verified Papers (ALL metadata completed and acknowledged by user):\n\n${paperDossier}`,
      '',
      'Produce a concise, publication-ready **Post-Citation Research Report** in clean Markdown with these exact sections:',
      '1. **Executive Synthesis** — concise synthesis of the research topic strictly citing the verified references as [1], [2], etc.',
      '2. **Paper-by-Paper Analysis** — key contribution, methodology focus, and relevance for each verified Ref [n].',
      '3. **Comparative Takeaways & Research Gaps** — cross-paper insights and open opportunities.',
      '4. **In-Text Citation Guidance** — concrete example sentences showing how to properly cite each verified paper in the chosen style to avoid plagiarism.',
      'Rules: Do NOT invent any papers, URLs, or facts outside the verified dossier above. Do NOT repeat the full bibliography at the end (the UI renders the complete verified bibliography table and certificate automatically).',
    ]
      .filter(Boolean)
      .join('\n');

    const response = await generateContentWithRetry(
      {
        model: modelUsed,
        contents: promptText,
        config: {
          systemInstruction:
            'You are CiteLoop, a scholarly research synthesis engine producing verified post-citation reports strictly grounded in completed, user-acknowledged academic references.',
          thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
        },
      },
      retryOpts ?? { maxRetries: 3, allowModelFallback: true }
    );

    reportMarkdown =
      (response.text ?? '').trim() ||
      buildDeterministicDemoReport(
        question,
        filedBy,
        sectionContext,
        citationStyle,
        validatedPapers
      );
  }

  return {
    reportId,
    generatedAt: nowIso,
    model: modelUsed,
    question,
    publication: input.publication,
    citationStyle,
    filedBy,
    sectionContext,
    reportMarkdown,
    papers: validatedPapers,
    plagiarismCertificate: {
      certificateId,
      verifiedAt: nowIso,
      filedBy,
      citationStyle,
      totalCitedPapers: validatedPapers.length,
      manuallyCompletedCount,
      allSourcesVerified: true,
      complianceNote: `Citation filing completed and verified for ${validatedPapers.length} scholarly reference(s) in ${citationStyle.toUpperCase()} format with ${manuallyCompletedCount} manually completed bibliographic field(s).`,
    },
  };
}
