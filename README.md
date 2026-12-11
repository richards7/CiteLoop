# CiteLoop — Research Agent with a Custom ReAct Loop, Semantic Cache & IEEE Citation Verifier

**CiteLoop** is a full-stack AI research web application built from scratch **without** any prebuilt `AgentExecutor`. A user submits a research question (or research keywords + optional publication like **IEEE**), and the backend executes a transparent multi-step ReAct loop—or a switchable LangGraph-style State-Graph engine—streaming every thought, parallel tool invocation, cache hit, and verified citation live to the browser over Server-Sent Events (SSE).

---

## System Architecture

```text
+-------------------------------------------------------------------------+
|                    React 19 + Tailwind v4 Frontend                      |
|  Workspace · Live SSE Execution Trace · Paper Citation & Manual Editor  |
|  History Table · Architecture Comparison · Direct Tool & Cache Inspector|
+------------------------------------+------------------------------------+
                                     |  POST /api/research/stream (SSE)
                                     |  POST /api/tools/test
                                     |  GET  /api/health | /api/cache/*
                                     v
+-------------------------------------------------------------------------+
|                     Express Backend (server.ts)                         |
|  - Input validation & secret/model sanitization (src/server/env.ts)     |
|  - SSE streaming with heartbeat & disconnect cancellation               |
+------------------------------------+------------------------------------+
                                     |
                                     v
+-------------------------------------------------------------------------+
|        Semantic Q&A Cache (src/server/semanticCache.ts)                 |
|  - Gemini dense embeddings (gemini-embedding-2) + cosine similarity     |
|  - Paraphrase match (>= 85%) -> instant response (0 LLM tokens/tools)   |
|  - Numeric-signature guard prevents math collision + lexical fallback   |
+------------------+-------------------------------------+----------------+
                   | Cache Hit (instant SSE)             | Cache Miss
                   v                                     v
       [Return Verified Answer]      +------------------------------------+
                                     |      Switchable Agent Runtime      |
                                     |  1) Custom ReAct Loop (imperative) |
                                     |  2) State-Graph Engine (declarative|
                                     |     agent_node <-> tools_node ->   |
                                     |     finalize_node -> END)          |
                                     |  Safeguards: 8-step cap, token     |
                                     |  budget, non-crashing tool errors  |
                                     +------------------+-----------------+
                                                        | Native Function Calling
                                                        | (Parallel Promise.all)
         +---------------------+------------------------+----------------------+
         |                     |                        |                      |
         v                     v                        v                      v
+-----------------+  +--------------------+   +------------------+   +------------------+
| search_academic |  |     web_search     |   |    fetch_page    |   |    calculator    |
|    _papers      |  | Tavily / DDG / Wiki|   | SSRF-safe + HTML |   | Safe recursive   |
| IEEE (10.1109), |  | + 15m LRU TTL Cache|   | cleaner + 15m    |   | math parser      |
| ACM, Springer,  |  +--------------------+   | LRU TTL Cache    |   | (zero eval())    |
| OpenAlex, arXiv |                           +------------------+   +------------------+
+--------+--------+                                     |
         |                                              |
         +----------------------+-----------------------+
                                v
+-------------------------------------------------------------------------+
|         Citation Audit & Anti-Plagiarism Pipeline                       |
|  - enforceFetchedCitations(): strips any URL not actually fetched       |
|  - Ref [n=1..k] IEEE / APA / BibTeX formatter & missing-field detector  |
|  - Interactive manual metadata editor + plagiarism acknowledgment       |
+-------------------------------------------------------------------------+
```

---

## Core Features & Optional Extensions
- **Hand-Written Custom ReAct Loop (`src/server/agent/reactLoop.ts`)**: Native Gemini (`gemini-4-hydrogen`) function calling with concurrent parallel tool execution (`Promise.all`)—zero prebuilt `AgentExecutor`.
- **State-Graph Comparison Engine (`src/server/agent/stateGraph.ts`)**: Declarative LangGraph-pattern `StateGraph` (`agent_node` ↔ `tools_node` → `finalize_node`) switchable live from the workspace toolbar.
- **Four Native Backend Tools (`src/server/tools/`)**:
  - `search_academic_papers`: Searches official scholarly registries (IEEE `10.1109` / IEEE Xplore, ACM, Springer, Elsevier, Nature, MDPI, arXiv, and all publications via OpenAlex + Crossref + arXiv), returning official publisher URLs, downloadable PDF links, `.bib` exports, and `Ref [n]` citations.
  - `web_search`: Uses Tavily Search API if `TAVILY_API_KEY` is configured, falling back automatically to live DuckDuckGo HTML search and Wikipedia OpenSearch.
  - `fetch_page`: SSRF-hardened (`http:`/`https:` only, DNS IP verification blocking loopback/private/metadata IP ranges across redirects), strips HTML boilerplate with Cheerio, and truncates safely.
  - `calculator`: Recursive-descent math expression parser (zero `eval()` / `new Function()`).
- **Semantic Q&A Cache (`src/server/semanticCache.ts`)**: Stores completed Q&A answers with `gemini-embedding-2` vectors so rephrased questions are served directly from memory with `0` LLM tokens and `0` external tool calls (plus 15-minute LRU TTL caches for searches and pages).
- **Runtime Safeguards & Anti-Plagiarism Citation Verification**:
  - Hard **8-step limit** and configurable **per-request token budget** (default `24,000` tokens) with tool-free final synthesis.
  - Tool failures return structured recoverable JSON to the model instead of crashing.
  - Strict citation verifier strips any unfetched URLs; academic papers highlight missing bibliographic fields (`volume`, `pages`, `doi`, `venue`, `authors`, `year`) and prompt the user to complete them manually before acknowledging `Ref [n]`.

---

## Docker Hub Image & Containerization

### Docker Hub Image Name
```text
<your-dockerhub-username>/citeloop-research-agent:latest
```
*(Replace `<your-dockerhub-username>` with your Docker Hub username once pushed, e.g. `aashishrichard/citeloop-research-agent:latest`.)*

### Build & Run Locally with Docker
```bash
# 1. Build the production multi-stage image
docker build -t <your-dockerhub-username>/citeloop-research-agent:latest .

# 2. Run the container on http://localhost:3000
docker run -d \
  --name citeloop \
  -p 3000:3000 \
  --env-file .env \
  <your-dockerhub-username>/citeloop-research-agent:latest

# 3. Verify health
curl http://localhost:3000/api/health

# 4. Stop and remove container
docker stop citeloop && docker rm citeloop
```

### Or Run with Docker Compose
```bash
cp .env.example .env
# Add your GEMINI_API_KEY (and optional TAVILY_API_KEY) to .env
docker compose up --build -d

# Stop
docker compose down
```

### Push Image to a New Docker Hub Repository
```bash
# 1. Log in to Docker Hub
docker login

# 2. Build & tag with your Docker Hub username (Docker Hub creates the repo automatically on push)
docker build -t <your-dockerhub-username>/citeloop-research-agent:latest -t <your-dockerhub-username>/citeloop-research-agent:v1.0.0 .

# 3. Push both tags to Docker Hub
docker push <your-dockerhub-username>/citeloop-research-agent:latest
docker push <your-dockerhub-username>/citeloop-research-agent:v1.0.0
```

### Pull & Run from Docker Hub Anywhere
```bash
docker pull <your-dockerhub-username>/citeloop-research-agent:latest
docker run -p 3000:3000 -e GEMINI_API_KEY="your-key" <your-dockerhub-username>/citeloop-research-agent:latest
```

---

## Push Source Code to GitHub
```bash
# Create an empty repo on https://github.com/new (e.g. citeloop-research-agent), then run:
git remote add origin https://github.com/<your-github-username>/citeloop-research-agent.git
git branch -M main
git push -u origin main
```

---

## Environment Variables
Copy `.env.example` to `.env` (never commit `.env`):

| Variable | Required | Default | Description |
| --- | --- | --- | --- |
| `GEMINI_API_KEY` | Yes (live mode) | — | Server-side Gemini API key (`Settings > Secrets` in AI Studio). |
| `AGENT_DEFAULT_MODEL` | Optional | `gemini-4-hydrogen` | Gemini model alias for the agent loop. |
| `TAVILY_API_KEY` | Optional | *(empty)* | Enables Tavily Search; omit to use built-in DuckDuckGo/Wikipedia search. |
| `PORT` | Optional | `3000` | HTTP server port. |

---

## Local Development & Verification Commands
```bash
npm install                       # Install dependencies
npm run dev                       # Start full-stack Express + Vite server on http://localhost:3000
npm test                          # Run all 24 Vitest unit & integration tests
npm run lint                      # TypeScript strict type-check (tsc --noEmit)
npm run build                     # Production Vite frontend build
npx tsx scripts/smoke-test.ts     # Quick API & SSE smoke test
npx tsx scripts/verify-all-cases.ts # End-to-end live verification suite
```

---

## Project Structure
```text
├── Dockerfile                          # Multi-stage production container (Node 22 Alpine, non-root)
├── .dockerignore                       # Excludes secrets, node_modules, tests, git metadata
├── docker-compose.yml                  # One-command container orchestration
├── GSD.md                              # Project tracking, decisions, and run log
├── README.md                           # Architecture, Docker Hub, GitHub & usage guide
├── .env.example                        # Environment variable template (placeholders only)
├── server.ts                           # Express + Vite server, SSE stream & Semantic Cache routing
├── src/
│   ├── shared/
│   │   ├── types.ts                    # Shared SSE, tool, citation & academic paper contracts
│   │   └── citationFormatter.ts        # IEEE, APA, BibTeX formatter & missing-field detector
│   ├── server/
│   │   ├── env.ts                      # Secret & model sanitizer
│   │   ├── cache.ts                    # LRU-bounded TTL cache
│   │   ├── semanticCache.ts            # Gemini-embedding Semantic Q&A Cache
│   │   ├── tools/                      # academicPapers, webSearch, fetchPage, calculator, ssrf
│   │   └── agent/                      # geminiClient, prompt, citations, reactLoop, stateGraph
│   ├── lib/sseClient.ts                # Streaming POST SSE client parser
│   ├── components/                     # TopBar, AnswerPanel, PaperCitationPanel, ExecutionTrace, etc.
│   └── App.tsx                         # Main workspace
├── tests/                              # 5 Vitest suites (24 passing tests)
├── docs/architecture-comparison.md     # Custom ReAct Loop vs. State-Graph comparison
└── scripts/                            # smoke-test.ts & verify-all-cases.ts
```
