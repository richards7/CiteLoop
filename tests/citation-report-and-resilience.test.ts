import { describe, expect, it } from 'vitest';
import type { GenerateContentParameters, GenerateContentResponse } from '@google/genai';
import {
  formatGeminiUserError,
  generateContentWithRetry,
} from '../src/server/agent/geminiClient.ts';
import { generatePostCitationReport } from '../src/server/citationReport.ts';
import { detectPublicationFromPrompt } from '../src/server/tools/academicPapers.ts';
import { recomputePaperCitation } from '../src/shared/citationFormatter.ts';
import type { AcademicPaperRecord } from '../src/shared/types.ts';

function makePaper(overrides: Partial<AcademicPaperRecord> = {}): AcademicPaperRecord {
  return recomputePaperCitation({
    id: 'ieee-llm-1',
    refNo: 1,
    title: 'A Survey on Large Language Models in Software Engineering',
    authors: ['Jane Doe', 'John Smith'],
    year: '2025',
    venue: 'IEEE Transactions on Software Engineering',
    publisher: 'IEEE',
    doi: '10.1109/TSE.2025.1234567',
    volume: '51',
    issue: '2',
    pages: '110-128',
    abstract: 'Comprehensive survey of LLM architectures, benchmarks, and safety in IEEE software engineering venues.',
    officialUrl: 'https://ieeexplore.ieee.org/document/10900001',
    pdfUrl: 'https://ieeexplore.ieee.org/stamp/stamp.jsp?tp=&arnumber=10900001',
    pdfAccess: 'publisher_download',
    sourceApi: 'openalex',
    missingFields: [],
    citationStatus: 'complete',
    formattedCitations: { ieee: '', apa: '', bibtex: '' },
    acknowledged: true,
    ...overrides,
  });
}

describe('Gemini 503 UNAVAILABLE Resilience & Model Fallback', () => {
  it('retries 503 high-demand errors and automatically falls back to gemini-3.5-flash-lite', async () => {
    const calledModels: string[] = [];

    const mockInvoker = async (
      params: GenerateContentParameters
    ): Promise<GenerateContentResponse> => {
      calledModels.push(params.model);
      if (params.model === 'gemini-4-hydrogen') {
        throw new Error(
          '{"error":{"code":503,"message":"This model is currently experiencing high demand. Spikes in demand are usually temporary. Please try again later.","status":"UNAVAILABLE"}}'
        );
      }
      return {
        text: 'Recovered via fallback model.',
      } as unknown as GenerateContentResponse;
    };

    const res = await generateContentWithRetry(
      { model: 'gemini-4-hydrogen', contents: 'Test prompt' },
      { maxRetries: 1, baseDelayMs: 5, allowModelFallback: true, invoker: mockInvoker }
    );

    expect(res.text).toBe('Recovered via fallback model.');
    expect(calledModels).toEqual([
      'gemini-4-hydrogen',
      'gemini-4-hydrogen',
      'gemini-3.5-flash-lite',
    ]);
  });

  it('formats 503 UNAVAILABLE errors cleanly instead of raw JSON', () => {
    const formatted = formatGeminiUserError(
      new Error(
        '{"error":{"code":503,"message":"This model is currently experiencing high demand.","status":"UNAVAILABLE"}}'
      )
    );
    expect(formatted.code).toBe('MODEL_UNAVAILABLE');
    expect(formatted.retryable).toBe(true);
    expect(formatted.message).toContain('503 UNAVAILABLE');
    expect(formatted.message).toContain('gemini-3.5-flash-lite');
  });
});

describe('Prompt Publication Auto-Detection & Post-Citation Report Gating', () => {
  it('auto-detects IEEE from natural language research prompts', () => {
    expect(
      detectPublicationFromPrompt(
        "research on keyword 'LLM' in ieee research papers and to download that doc in my system"
      )
    ).toBe('IEEE');
    expect(detectPublicationFromPrompt('Find ACM papers on transformers')).toBe('ACM');
    expect(detectPublicationFromPrompt('General climate change overview')).toBeUndefined();
  });

  it('blocks post-citation report generation when required manual fields are missing', async () => {
    const incompletePaper = makePaper({ volume: '', pages: '', acknowledged: true });
    expect(incompletePaper.citationStatus).toBe('needs_manual_input');

    await expect(
      generatePostCitationReport({
        question: "research on keyword 'LLM' in ieee research papers",
        publication: 'IEEE',
        citationStyle: 'ieee',
        filedBy: 'Aashish Richard',
        papers: [incompletePaper],
        demoMode: true,
      })
    ).rejects.toThrow(/missing required fields: volume, pages/i);
  });

  it('blocks post-citation report generation when paper is not acknowledged by user', async () => {
    const unackedPaper = makePaper({ acknowledged: false });

    await expect(
      generatePostCitationReport({
        question: "research on keyword 'LLM' in ieee research papers",
        publication: 'IEEE',
        citationStyle: 'ieee',
        filedBy: 'Aashish Richard',
        papers: [unackedPaper],
        demoMode: true,
      })
    ).rejects.toThrow(/not been acknowledged/i);
  });

  it('generates verified post-citation report & certificate after manual completion', async () => {
    const completedPaper = makePaper({
      manuallyCompletedFields: ['volume', 'pages'],
      acknowledged: true,
    });

    const report = await generatePostCitationReport(
      {
        question: "research on keyword 'LLM' in ieee research papers",
        publication: 'IEEE',
        citationStyle: 'ieee',
        filedBy: 'Aashish Richard',
        sectionContext: 'Section II — Literature Review',
        papers: [completedPaper],
      },
      {
        invoker: async () =>
          ({
            text: '### Executive Synthesis\nLLM research in IEEE venues demonstrates rapid progress [1].',
          }) as unknown as GenerateContentResponse,
      }
    );

    expect(report.reportId).toMatch(/^RPT-/);
    expect(report.plagiarismCertificate.certificateId).toMatch(/^CERT-/);
    expect(report.plagiarismCertificate.totalCitedPapers).toBe(1);
    expect(report.plagiarismCertificate.manuallyCompletedCount).toBe(2);
    expect(report.plagiarismCertificate.allSourcesVerified).toBe(true);
    expect(report.reportMarkdown).toContain('[1]');
    expect(report.papers[0].formattedCitations.ieee).toContain('vol. 51');
    expect(report.papers[0].formattedCitations.ieee).toContain('pp. 110-128');
  });
});
