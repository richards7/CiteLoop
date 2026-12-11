import 'dotenv/config';
import express, { type Request, type Response } from 'express';
import crypto from 'node:crypto';
import fs from 'node:fs';
import path from 'node:path';
import { fileURLToPath } from 'node:url';
import type {
  AgentEngine,
  FinalAnswerPayload,
  PostCitationReportRequest,
  ResearchRequestPayload,
  ResearchSSEEvent,
} from './src/shared/types.ts';
import {
  formatGeminiUserError,
  getActiveGeminiKeySource,
  getDefaultGeminiModel,
  isGeminiConfigured,
} from './src/server/agent/geminiClient.ts';
import {
  clampMaxSteps,
  clampTokenBudget,
  runCustomReActLoop,
} from './src/server/agent/reactLoop.ts';
import { runStateGraphAgent } from './src/server/agent/stateGraph.ts';
import { generatePostCitationReport } from './src/server/citationReport.ts';
import { sanitizeEnvValue } from './src/server/env.ts';
import { semanticAnswerCache } from './src/server/semanticCache.ts';
import { detectPublicationFromPrompt } from './src/server/tools/academicPapers.ts';
import {
  clearAllCaches,
  dispatchToolCall,
  getCacheStats,
} from './src/server/tools/index.ts';
import { assertPublicUrl } from './src/server/tools/ssrf.ts';

const __filename = fileURLToPath(import.meta.url);
const __dirname = path.dirname(__filename);
const PORT = Number(process.env.PORT || 3000);
const IS_PRODUCTION = process.env.NODE_ENV === 'production';

function writeSSE(res: Response, event: ResearchSSEEvent): void {
  if (res.writableEnded || res.destroyed) return;
  res.write(`event: ${event.type}\n`);
  res.write(`data: ${JSON.stringify(event)}\n\n`);
}

export function createApp() {
  const app = express();
  app.set('trust proxy', 1);
  app.use(express.json({ limit: '128kb' }));

  // Health & runtime configuration status (never exposes secrets)
  app.get('/api/health', (_req: Request, res: Response) => {
    res.json({
      status: 'ok',
      model: getDefaultGeminiModel(),
      geminiConfigured: isGeminiConfigured(),
      apiKeySource: getActiveGeminiKeySource(),
      searchProvider: sanitizeEnvValue(process.env.TAVILY_API_KEY)
        ? 'tavily'
        : 'duckduckgo',
      cache: getCacheStats(),
    });
  });

  // Cache stats, semantic cache inspection, and reset endpoints
  app.get('/api/cache/stats', (_req: Request, res: Response) => {
    res.json(getCacheStats());
  });

  app.get('/api/cache/semantic', (_req: Request, res: Response) => {
    res.json({
      entries: semanticAnswerCache.listEntries(),
      stats: semanticAnswerCache.getStats(),
    });
  });

  app.post('/api/cache/clear', (_req: Request, res: Response) => {
    const stats = clearAllCaches();
    res.json({ cleared: true, stats });
  });

  // Direct tool testing endpoint for the Tools inspector panel
  app.post('/api/tools/test', async (req: Request, res: Response) => {
    const { tool, args } = req.body as {
      tool?: string;
      args?: Record<string, unknown>;
    };

    if (
      tool !== 'web_search' &&
      tool !== 'fetch_page' &&
      tool !== 'calculator' &&
      tool !== 'search_academic_papers'
    ) {
      res.status(400).json({
        error:
          'Invalid tool name. Expected "search_academic_papers", "web_search", "fetch_page", or "calculator".',
      });
      return;
    }

    if (
      args !== undefined &&
      (typeof args !== 'object' || args === null || Array.isArray(args))
    ) {
      res.status(400).json({ error: 'Tool arguments must be a JSON object.' });
      return;
    }

    const result = await dispatchToolCall(tool, args ?? {});
    res.json(result);
  });

  // Safe server-side PDF download proxy (SSRF-protected) so papers save directly to the user's system
  app.get('/api/papers/download', async (req: Request, res: Response) => {
    const rawUrl = typeof req.query.url === 'string' ? req.query.url.trim() : '';
    const rawName =
      typeof req.query.filename === 'string' ? req.query.filename.trim() : 'research-paper.pdf';

    if (!rawUrl) {
      res.status(400).json({ error: 'Missing required "url" query parameter.' });
      return;
    }

    const safeFilename =
      rawName
        .replace(/[^a-zA-Z0-9._-]+/g, '-')
        .replace(/^-+|-+$/g, '')
        .slice(0, 96) || 'research-paper.pdf';
    const finalName = safeFilename.toLowerCase().endsWith('.pdf')
      ? safeFilename
      : `${safeFilename}.pdf`;

    const controller = new AbortController();
    const timer = setTimeout(() => controller.abort(), 12_000);

    try {
      const safeUrl = await assertPublicUrl(rawUrl);
      const upstream = await fetch(safeUrl.toString(), {
        headers: {
          'User-Agent': 'CiteLoopResearchAgent/1.0 (Academic PDF Downloader)',
          Accept: 'application/pdf,application/octet-stream;q=0.9,*/*;q=0.5',
        },
        redirect: 'follow',
        signal: controller.signal,
      });

      if (!upstream.ok) {
        res.status(422).json({
          available: false,
          reason: 'publisher_login_required',
          status: upstream.status,
          message: `Publisher returned HTTP ${upstream.status}. Open the official IEEE/publisher page to download with institutional access, or save the local Paper Dossier document instead.`,
        });
        return;
      }

      const contentType = (upstream.headers.get('content-type') || '').toLowerCase();
      const buffer = Buffer.from(await upstream.arrayBuffer());
      const MAX_BYTES = 25 * 1024 * 1024;
      if (buffer.byteLength === 0 || buffer.byteLength > MAX_BYTES) {
        res.status(422).json({
          available: false,
          reason: 'invalid_size',
          message: 'Upstream PDF could not be retrieved directly.',
        });
        return;
      }

      const isPdfMagic = buffer.subarray(0, 5).toString('ascii') === '%PDF-';
      if (!isPdfMagic && !contentType.includes('application/pdf')) {
        res.status(422).json({
          available: false,
          reason: 'publisher_login_required',
          message:
            'Publisher returned an HTML access/login page instead of an open-access PDF. Saving local Paper Dossier document and providing direct publisher PDF link.',
        });
        return;
      }

      res.setHeader('Content-Type', 'application/pdf');
      res.setHeader('Content-Disposition', `attachment; filename="${finalName}"`);
      res.setHeader('Content-Length', String(buffer.byteLength));
      res.setHeader('X-Content-Type-Options', 'nosniff');
      res.send(buffer);
    } catch (err) {
      const msg = err instanceof Error ? err.message : 'Unable to fetch PDF.';
      const statusCode = msg.toLowerCase().includes('blocked') || msg.toLowerCase().includes('private') ? 400 : 422;
      res.status(statusCode).json({
        available: false,
        reason: statusCode === 400 ? 'blocked_url' : 'fetch_failed',
        message: msg,
      });
    } finally {
      clearTimeout(timer);
    }
  });

  // Post-citation report generator (runs strictly AFTER manual citation completion & acknowledgment)
  app.post('/api/citations/report', async (req: Request, res: Response) => {
    try {
      const payload = (req.body ?? {}) as PostCitationReportRequest;
      const report = await generatePostCitationReport(payload);
      res.json(report);
    } catch (err) {
      const customStatus = (err as Error & { statusCode?: number }).statusCode;
      if (customStatus === 400) {
        res.status(400).json({ error: (err as Error).message, code: 'INCOMPLETE_CITATIONS' });
        return;
      }
      const formatted = formatGeminiUserError(err);
      const httpStatus =
        formatted.code === 'MODEL_UNAVAILABLE'
          ? 503
          : formatted.code === 'RESOURCE_EXHAUSTED'
            ? 429
            : formatted.code === 'PERMISSION_DENIED'
              ? 403
              : 500;
      res.status(httpStatus).json({
        error: formatted.message,
        code: formatted.code,
        retryable: formatted.retryable,
      });
    }
  });

  // Main Server-Sent Events (SSE) endpoint for the ReAct / State-Graph research agent
  app.post('/api/research/stream', async (req: Request, res: Response) => {
    const body = (req.body ?? {}) as ResearchRequestPayload;
    const question =
      typeof body.question === 'string' ? body.question.trim() : '';

    if (question.length < 3 || question.length > 1000) {
      res.status(400).json({
        error: 'Research question must be between 3 and 1,000 characters.',
      });
      return;
    }

    const engine: AgentEngine =
      body.engine === 'state-graph' ? 'state-graph' : 'custom-react';
    const maxSteps = clampMaxSteps(body.maxSteps);
    const tokenBudget = clampTokenBudget(body.tokenBudget);
    const demoMode = Boolean(body.demoMode);
    const bypassCache = Boolean(body.bypassCache);
    const publication =
      typeof body.publication === 'string' && body.publication.trim()
        ? body.publication.trim().slice(0, 64)
        : detectPublicationFromPrompt(question);
    const cacheScope = demoMode ? 'demo' : 'live';
    const semanticLookupKey = publication
      ? `[Publication: ${publication}] ${question}`
      : question;

    if (!demoMode && !isGeminiConfigured()) {
      res.status(503).json({
        error:
          'GEMINI_API_KEY is not configured on the server. Add GEMINI_API_KEY in Settings > Secrets (or .env for local runs), or enable Offline Demo Replay.',
        code: 'MISSING_API_KEY',
      });
      return;
    }

    // Configure SSE response headers
    res.setHeader('Content-Type', 'text/event-stream; charset=utf-8');
    res.setHeader('Cache-Control', 'no-cache, no-transform');
    res.setHeader('Connection', 'keep-alive');
    res.setHeader('X-Accel-Buffering', 'no');
    res.flushHeaders?.();

    const abortController = new AbortController();
    res.on('close', () => {
      if (!res.writableEnded) {
        abortController.abort();
      }
    });

    // Heartbeat comment every 15s to keep SSE connections alive through proxies
    const heartbeat = setInterval(() => {
      if (!res.writableEnded && !res.destroyed) {
        res.write(': heartbeat\n\n');
      }
    }, 15_000);

    try {
      // 1. Semantic Cache lookup — answers paraphrased repeats directly from memory
      if (!bypassCache) {
        const lookupStarted = Date.now();
        const match = await semanticAnswerCache.lookup(
          semanticLookupKey,
          cacheScope
        );
        if (match) {
          const runId = crypto.randomUUID();
          const nowIso = new Date().toISOString();
          const similarityPct = Math.round(match.similarity * 1000) / 10;

          writeSSE(res, {
            type: 'run_started',
            runId,
            question,
            engine,
            model: match.entry.payload.model,
            maxSteps,
            tokenBudget,
            demoMode,
            startedAt: nowIso,
          });

          writeSSE(res, {
            type: 'step_started',
            stepNumber: 1,
            nodeName: 'semantic_cache',
            startedAt: nowIso,
          });

          writeSSE(res, {
            type: 'thought',
            stepNumber: 1,
            nodeName: 'semantic_cache',
            thought: `Semantic cache hit (${similarityPct}% ${match.method} similarity with previously answered question: "${match.entry.question}"). Returning verified grounded answer and citations directly from semantic cache memory with 0 backend tool calls and 0 LLM generation tokens.`,
          });

          writeSSE(res, {
            type: 'step_completed',
            stepNumber: 1,
            nodeName: 'semantic_cache',
            promptTokens: 0,
            outputTokens: 0,
            totalTokens: 0,
            tokenBudget,
            completedAt: new Date().toISOString(),
          });

          const cachedPayload: FinalAnswerPayload = {
            ...match.entry.payload,
            engine,
            stepsUsed: 0,
            maxSteps,
            stepLimitReached: false,
            tokenUsage: {
              promptTokens: 0,
              outputTokens: 0,
              totalTokens: 0,
              budget: tokenBudget,
              budgetExceeded: false,
            },
            cacheHits: 1,
            durationMs: Math.max(1, Date.now() - lookupStarted),
            stopReason: 'completed',
            semanticCacheHit: true,
            semanticSimilarity: match.similarity,
            semanticMatchMethod: match.method,
            matchedQuestion: match.entry.question,
          };

          writeSSE(res, {
            type: 'final_answer',
            payload: cachedPayload,
          });
          return;
        }
      }

      // 2. Cache miss -> run live agent loop
      const runner =
        engine === 'state-graph' ? runStateGraphAgent : runCustomReActLoop;

      const finalPayload = await runner({
        question,
        publication,
        engine,
        maxSteps,
        tokenBudget,
        model: getDefaultGeminiModel(),
        demoMode,
        signal: abortController.signal,
        emit: (event) => writeSSE(res, event),
      });

      // Store completed grounded runs into the semantic Q&A cache
      if (finalPayload && finalPayload.stopReason === 'completed') {
        await semanticAnswerCache.store(
          semanticLookupKey,
          cacheScope,
          finalPayload
        );
      }
    } catch (err) {
      const formatted = formatGeminiUserError(err);
      writeSSE(res, {
        type: 'error',
        message: formatted.message,
        code: formatted.code,
      });
    } finally {
      clearInterval(heartbeat);
      if (!res.writableEnded) {
        res.end();
      }
    }
  });

  return app;
}

async function startServer() {
  const app = createApp();
  const distDir = path.resolve(__dirname, 'dist');

  if (!IS_PRODUCTION) {
    const { createServer: createViteServer } = await import('vite');
    const vite = await createViteServer({
      server: { middlewareMode: true },
      appType: 'spa',
    });
    app.use(vite.middlewares);
  } else if (fs.existsSync(distDir)) {
    app.use(express.static(distDir));
    app.get('*', (_req, res) => {
      res.sendFile(path.join(distDir, 'index.html'));
    });
  }

  app.listen(PORT, '0.0.0.0', () => {
    console.log(
      `[CiteLoop] Server running at http://localhost:${PORT} (mode: ${
        IS_PRODUCTION ? 'production' : 'development'
      }, model: ${getDefaultGeminiModel()}, search: ${
        sanitizeEnvValue(process.env.TAVILY_API_KEY) ? 'tavily' : 'duckduckgo'
      })`
    );
  });
}

// Only bind port when executed directly (not when imported by Vitest)
const isDirectExecution =
  process.argv[1] && path.resolve(process.argv[1]) === path.resolve(__filename);

if (isDirectExecution) {
  startServer().catch((err) => {
    console.error('[CiteLoop] Fatal startup error:', err);
    process.exit(1);
  });
}
