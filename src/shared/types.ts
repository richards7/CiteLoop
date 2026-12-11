export type AgentEngine = 'custom-react' | 'state-graph';

export type ToolName =
  | 'web_search'
  | 'fetch_page'
  | 'calculator'
  | 'search_academic_papers';

export type CitationFieldName =
  | 'authors'
  | 'year'
  | 'venue'
  | 'doi'
  | 'volume'
  | 'pages';

export interface AcademicPaperRecord {
  id: string;
  refNo: number;
  title: string;
  authors: string[];
  year: string;
  venue: string;
  publisher: string;
  doi: string;
  volume: string;
  issue: string;
  pages: string;
  abstract: string;
  officialUrl: string;
  pdfUrl: string;
  pdfAccess: 'direct_pdf' | 'publisher_download';
  sourceApi: 'crossref' | 'openalex' | 'arxiv' | 'demo';
  missingFields: CitationFieldName[];
  citationStatus: 'complete' | 'needs_manual_input';
  formattedCitations: {
    ieee: string;
    apa: string;
    bibtex: string;
  };
  acknowledged?: boolean;
  manuallyCompletedFields?: CitationFieldName[];
}

export type CitationStyle = 'ieee' | 'apa' | 'bibtex';

export interface PostCitationReportRequest {
  question: string;
  publication?: string;
  citationStyle: CitationStyle;
  filedBy: string;
  sectionContext?: string;
  researchSummary?: string;
  papers: AcademicPaperRecord[];
  demoMode?: boolean;
}

export interface PlagiarismCertificate {
  certificateId: string;
  verifiedAt: string;
  filedBy: string;
  citationStyle: CitationStyle;
  totalCitedPapers: number;
  manuallyCompletedCount: number;
  allSourcesVerified: boolean;
  complianceNote: string;
}

export interface PostCitationReportResponse {
  reportId: string;
  generatedAt: string;
  model: string;
  question: string;
  publication?: string;
  citationStyle: CitationStyle;
  filedBy: string;
  sectionContext: string;
  reportMarkdown: string;
  papers: AcademicPaperRecord[];
  plagiarismCertificate: PlagiarismCertificate;
}

export interface ResearchRequestPayload {
  question: string;
  publication?: string;
  engine?: AgentEngine;
  maxSteps?: number;
  tokenBudget?: number;
  demoMode?: boolean;
  bypassCache?: boolean;
}

export interface SearchResultItem {
  title: string;
  url: string;
  snippet: string;
  source?: string;
}

export interface FetchedPageRecord {
  url: string;
  finalUrl: string;
  title: string;
  domain: string;
  excerpt: string;
  contentLength: number;
  truncated: boolean;
  fetchedAt: string;
  cached: boolean;
}

export interface CitationItem {
  index: number;
  url: string;
  title: string;
  domain: string;
  excerpt: string;
}

export interface ToolCallTrace {
  id: string;
  name: ToolName;
  args: Record<string, unknown>;
  status: 'running' | 'success' | 'error';
  summary?: string;
  error?: string;
  cached?: boolean;
  durationMs?: number;
  rawPreview?: string;
}

export interface AgentStepTrace {
  stepNumber: number;
  nodeName?: string;
  thought: string;
  parallelBatch: boolean;
  toolCalls: ToolCallTrace[];
  promptTokens: number;
  outputTokens: number;
  totalTokensAfterStep: number;
  startedAt: string;
  completedAt?: string;
}

export interface TokenUsageSummary {
  promptTokens: number;
  outputTokens: number;
  totalTokens: number;
  budget: number;
  budgetExceeded: boolean;
}

export interface CitationAudit {
  fetchedCount: number;
  citedCount: number;
  removedUnfetchedUrls: string[];
}

export interface FinalAnswerPayload {
  answer: string;
  citations: CitationItem[];
  citationAudit: CitationAudit;
  fetchedPages: FetchedPageRecord[];
  stepsUsed: number;
  maxSteps: number;
  stepLimitReached: boolean;
  tokenUsage: TokenUsageSummary;
  engine: AgentEngine;
  model: string;
  demoMode: boolean;
  cacheHits: number;
  durationMs: number;
  stopReason: 'completed' | 'step_limit' | 'token_budget';
  semanticCacheHit?: boolean;
  semanticSimilarity?: number;
  semanticMatchMethod?: 'embedding' | 'lexical' | 'exact';
  matchedQuestion?: string;
  papers?: AcademicPaperRecord[];
  publicationFilter?: string;
}

export type ResearchSSEEvent =
  | {
      type: 'run_started';
      runId: string;
      question: string;
      engine: AgentEngine;
      model: string;
      maxSteps: number;
      tokenBudget: number;
      demoMode: boolean;
      startedAt: string;
    }
  | {
      type: 'step_started';
      stepNumber: number;
      nodeName?: string;
      startedAt: string;
    }
  | {
      type: 'thought';
      stepNumber: number;
      nodeName?: string;
      thought: string;
    }
  | {
      type: 'tool_call';
      stepNumber: number;
      callId: string;
      name: ToolName;
      args: Record<string, unknown>;
      parallelCount: number;
    }
  | {
      type: 'tool_result';
      stepNumber: number;
      callId: string;
      name: ToolName;
      status: 'success' | 'error';
      summary: string;
      error?: string;
      cached: boolean;
      durationMs: number;
      rawPreview?: string;
      fetchedPage?: FetchedPageRecord;
      papers?: AcademicPaperRecord[];
    }
  | {
      type: 'step_completed';
      stepNumber: number;
      nodeName?: string;
      promptTokens: number;
      outputTokens: number;
      totalTokens: number;
      tokenBudget: number;
      completedAt: string;
    }
  | {
      type: 'safeguard_triggered';
      reason: 'step_limit' | 'token_budget';
      message: string;
      stepNumber: number;
      totalTokens: number;
    }
  | {
      type: 'final_answer';
      payload: FinalAnswerPayload;
    }
  | {
      type: 'error';
      message: string;
      code?: string;
    };

export interface ResearchSessionRecord {
  id: string;
  question: string;
  engine: AgentEngine;
  createdAt: string;
  steps: AgentStepTrace[];
  result: FinalAnswerPayload | null;
  error?: string;
  safeguardNotice?: string;
}

export interface CacheStatsResponse {
  searchEntries: number;
  pageEntries: number;
  searchHits: number;
  pageHits: number;
  semanticEntries: number;
  semanticHits: number;
  semanticThreshold: number;
  ttlSeconds: number;
}
