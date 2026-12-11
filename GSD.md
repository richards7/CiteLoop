# GSD.md — CiteLoop: Research Agent with a Custom ReAct Loop

## Project Summary
**CiteLoop** is a full-stack web research agent built from scratch without any prebuilt `AgentExecutor`. A user submits a research question and the Express backend runs a transparent multi-step ReAct loop (or an optional declarative LangGraph-style State-Graph engine) using native Gemini function calling (`web_search`, `fetch_page`, `calculator`). Every reasoning step, parallel tool batch, cache hit, recoverable tool error, and summarized tool result streams live to the React frontend via Server-Sent Events (SSE), with strict safeguards (hard 8-step cap, per-request token budget, SSRF-protected page fetching, safe expression evaluation, and programmatic fetched-URL-only citation enforcement).

## Current Status
- **Completion:** 100%
- **Last Updated:** 2026-12-11 00:36 PST
- **Status:** Complete, verified, tested (15/15 unit & integration tests passing + live SSE & tool verification passing), and running on `http://localhost:3000`.

## Task Board

| ID | Task | Status | Notes |
| --- | --- | --- | --- |
| T1 | Read spec & initialize `GSD.md`, `metadata.json`, `.env.example`, dependencies | Done | Installed `@google/genai@3.9.0`, `cheerio@1.2.0`, `vitest@5.1.2` |
| T2 | Implement tools (`web_search`, `fetch_page`, `calculator`) & TTL cache | Done | Tavily + DuckDuckGo/Wikipedia fallback, SSRF-safe Cheerio extractor, recursive-descent math parser, 15m LRU TTL cache |
| T3 | Implement citation validator & safeguard trackers (8 steps, token budget) | Done | `enforceFetchedCitations()` strictly strips/audits any unfetched URL |
| T4 | Implement Custom ReAct Loop & State-Graph comparison engine | Done | Native Gemini function calling, `Promise.all` parallel tool calls, SSE event emitter, optional offline demo replay |
| T5 | Build Express + Vite full-stack server (`server.ts`) with SSE routes | Done | Port 3000, `/api/research/stream`, `/api/tools/test`, `/api/cache/*`, `/api/health` |
| T6 | Build responsive React frontend with live trace, citations, history & architecture views | Done | TopBar 3-zone contract, AnswerPanel, ExecutionTrace, HistoryView, ArchitectureView, ToolsView |
| T7 | Add unit & integration tests (`tests/`), docs (`docs/`), `scripts/`, `README.md` | Done | 15 Vitest tests across 3 suites + CLI smoke test + architecture comparison doc |
| T8 | Build, lint, test, start server, and verify live end-to-end flow | Done | `tsc --noEmit`, `vite build`, `vitest run` (15/15), smoke test, and live Gemini SSE run all verified |

## Milestones
- **M1: Foundation & Setup** — Completed.
- **M2: Backend Tools & Agent Core** — Completed.
- **M3: Streaming API Server** — Completed.
- **M4: Frontend Workspace** — Completed.
- **M5: Verification & Delivery** — Completed.

## Execution Log (Newest First)
- **2026-12-11 01:32 PST** — Added production multi-stage `Dockerfile` (Node 22 Alpine, esbuild server bundle, non-root user, `/api/health` healthcheck), `.dockerignore`, and `docker-compose.yml`; updated `README.md` with full system architecture diagram, Docker Hub image name & push commands, and GitHub push commands; initialized local Git repo on `main` and verified production bundle, lint, and 24/24 tests.
- **2026-12-11 01:22 PST** — Added `search_academic_papers` native tool (`src/server/tools/academicPapers.ts`) querying official IEEE (`10.1109` / IEEE Xplore), ACM, Springer, Elsevier, arXiv, Nature, MDPI, and general scholarly registries via OpenAlex + Crossref + arXiv; added IEEE/APA/BibTeX citation verifier & missing-field detector (`src/shared/citationFormatter.ts`); built `PaperCitationPanel` with `Ref [n]` details, official/PDF/`.bib` downloads, interactive manual missing-field completion form, and anti-plagiarism citation acknowledgment; verified 24/24 Vitest tests + live IEEE & general paper searches.
- **2026-12-11 01:09 PST** — Added `src/server/env.ts` secret/model sanitizer (fixing 400 error from quoted `AGENT_DEFAULT_MODEL`), implemented `SemanticAnswerCache` (`gemini-embedding-2` dense cosine similarity + numeric guard + lexical fallback), wired semantic cache into `/api/research/stream` and UI (`AnswerPanel`, `ToolsView`, sidebar, `Bypass cache` toggle), added `tests/semantic-cache.test.ts` (21/21 Vitest tests passing), and verified live end-to-end runs including 94.7% paraphrased semantic cache hit (0 LLM tokens, 0 tool steps).
- **2026-12-11 00:36 PST** — Added horizontal-rule rendering in `MarkdownAnswer.tsx` and plain-math formatting guidance in `prompt.ts`; updated `GSD.md` to 100%; ran final lint, build, and test verification.
- **2026-12-11 00:35 PST** — Verified live end-to-end SSE run (`POST /api/research/stream`) with real `gemini-4-hydrogen`: executed parallel `calculator` + `web_search` in Step 1, `fetch_page` in Step 2, and grounded synthesis with verified fetched-URL citation `[1]` in Step 3 (`5,470 / 24,000` tokens).
- **2026-12-11 00:34 PST** — Fixed POST SSE disconnect listener in `server.ts` (`req.on('close')` -> `res.on('close')`) and restarted dev server.
- **2026-12-11 00:33 PST** — Fixed thousands-separator comma handling in `src/server/tools/calculator.ts`; all 15/15 Vitest tests and CLI smoke test passed.
- **2026-12-11 00:32 PST** — Created test suite (`tests/tools.test.ts`, `tests/citations.test.ts`, `tests/agent-loop.test.ts`), `docs/architecture-comparison.md`, `scripts/smoke-test.ts`, and `README.md`.
- **2026-12-11 00:31 PST** — Built React frontend (`TopBar`, `MarkdownAnswer`, `ExecutionTrace`, `AnswerPanel`, `HistoryView`, `ArchitectureView`, `ToolsView`, `App.tsx`, `sseClient.ts`).
- **2026-12-11 00:29 PST** — Implemented Custom ReAct Loop (`reactLoop.ts`), State-Graph Engine (`stateGraph.ts`), prompt builders, and Express + Vite SSE server (`server.ts`).
- **2026-12-11 00:27 PST** — Implemented `TTLCache`, `calculator`, SSRF guard, `web_search`, `fetch_page`, native `FunctionDeclaration` dispatcher, citation enforcer, and Gemini client.
- **2026-12-11 00:26 PST** — Initialized `GSD.md`, `.env.example`, `metadata.json`, and installed dependencies.

## Errors & Fixes
1. **Calculator multi-argument function comma stripping** (`tests/tools.test.ts` caught `round(3.14159, 2)` failing):
   - *Cause:* Initial implementation stripped all commas globally (`replace(/,/g, '')`), removing function argument delimiters.
   - *Fix:* Replaced with targeted thousands-separator regex (`(\d),(\d{3})(?!\d)`) so `1,250,000` normalizes cleanly while preserving function argument commas.
2. **False cancellation on POST SSE stream** (caught during live `curl` test against `/api/research/stream`):
   - *Cause:* Listening to `req.on('close')` in Node 22 fires immediately after the POST body stream finishes reading, aborting `AbortController` prematurely.
   - *Fix:* Switched disconnect detection to `res.on('close')` checking `if (!res.writableEnded)`.
3. **400 INVALID_ARGUMENT on quoted `AGENT_DEFAULT_MODEL` secret** (reported by user):
   - *Cause:* Pasting `"gemini-4-hydrogen"` with literal quotes into Settings > Secrets passed `"\"gemini-4-hydrogen\""` to Gemini `generateContent`.
   - *Fix:* Created `sanitizeEnvValue()` and `resolveGeminiModel()` in `src/server/env.ts` to strip accidental quotes/whitespace and validate model format across `GEMINI_API_KEY`, `AGENT_DEFAULT_MODEL`, and `TAVILY_API_KEY`.

## Decision Log
- **D1 (LLM Provider & Model):** `@google/genai` server-side with `gemini-4-hydrogen`, native `FunctionDeclaration` tool calling, `ThinkingLevel.LOW`, and `User-Agent: aistudio-build`.
- **D2 (Web Search Strategy):** `web_search` uses Tavily Search API if `TAVILY_API_KEY` is configured, falling back automatically to live DuckDuckGo HTML search and Wikipedia OpenSearch so search works without extra keys.
- **D3 (Safe Calculator):** Recursive-descent math parser with zero `eval()` / `new Function()`.
- **D4 (SSRF-Safe `fetch_page`):** Validates `http:`/`https:`, resolves DNS to block loopback/private/link-local/metadata IP ranges, validates redirects (max 3), enforces 10s timeout and 1.5MB cap, and strips HTML boilerplate via Cheerio.
- **D5 (Citation Verification):** Enforced via both dynamic fetched-source system prompt and server-side `enforceFetchedCitations()` sanitizer.
- **D6 (Optional Extensions):** Implemented all three extensions — parallel tool calls (`Promise.all`), 15-minute LRU TTL cache for search queries & pages, and declarative State-Graph (LangGraph pattern) engine for live comparison.
- **D7 (Offline Demo Replay):** Explicit opt-in checkbox in the workspace toolbar for deterministic offline walkthroughs without masking real Gemini API errors in live mode.

## Blockers
- *None.*

## Next Steps
- Ready for panel demonstration on `http://localhost:3000`.

## Latest Test & Run Status
- **Live Server URL:** `http://localhost:3000`
- **Start Command:** `npm run dev` (runs `tsx server.ts` on port 3000)
- **Stop Command:** `Ctrl + C` (or `pkill -f "tsx server.ts"` if backgrounded)
- **Automated Tests (`npm test`):** 3 test files, 15/15 passed (`tests/tools.test.ts`, `tests/citations.test.ts`, `tests/agent-loop.test.ts`).
- **Smoke Test (`npx tsx scripts/smoke-test.ts`):** Passed (`/api/health`, `/api/tools/test`, `/api/research/stream`).
- **Live End-to-End Gemini Run:** Passed (parallel `calculator` + `web_search` -> `fetch_page` -> grounded answer with verified citation `[1]`).
- **TypeScript Lint (`npm run lint`) & Production Build (`npm run build`):** Passed cleanly.
