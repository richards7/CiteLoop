# Loop Architecture Comparison: Custom ReAct Loop vs. State-Graph Engine

CiteLoop implements **both** an imperative Custom ReAct Loop (`src/server/agent/reactLoop.ts`) and a declarative LangGraph-style State-Graph Engine (`src/server/agent/stateGraph.ts`) sharing the same Gemini native function calling declarations, backend tools, safeguard limits, citation verifier, and SSE streaming contract.

## 1. Custom ReAct Loop (`runCustomReActLoop`)
- **Structure**: Explicit `while (stepsUsed < maxSteps)` async loop.
- **Turn cycle**:
  1. Build dynamic system instruction containing the live `fetchedPages` registry.
  2. Call Gemini (`gemini-4-hydrogen`) with `RESEARCH_TOOL_DECLARATIONS` (`web_search`, `fetch_page`, `calculator`).
  3. Preserve the full `candidateContent` (including `thoughtSignature` and `functionCall` parts) in conversation history.
  4. If `functionCalls.length === 0`, exit the loop and run `enforceFetchedCitations`.
  5. Otherwise emit `thought` + `tool_call` SSE events, execute all tool calls concurrently via `Promise.all`, emit `tool_result` events, and push `functionResponse` parts back onto history.
  6. If `stepsUsed >= maxSteps` (hard cap 8) or `totalTokens >= tokenBudget`, emit `safeguard_triggered` and run one final tool-free synthesis turn.
- **Strengths**: Minimal moving parts, transparent stack traces, zero framework lock-in.

## 2. State-Graph Engine (`runStateGraphAgent`)
- **Structure**: Declarative `StateGraph<ResearchGraphState>` with explicit nodes and conditional edge routers:
  - `START -> agent_node`
  - `agent_node --(token_budget)--> finalize_node`
  - `agent_node --(pendingToolCalls > 0)--> tools_node`
  - `agent_node --(answer ready)--> END`
  - `tools_node --(step_limit)--> finalize_node`
  - `tools_node --(continue)--> agent_node`
  - `finalize_node -> END`
- **State management**: Each node returns an immutable partial state patch merged into `ResearchGraphState`.
- **Strengths**: Clean separation of reasoning (`agent_node`), side-effecting tool execution (`tools_node`), and safeguard recovery (`finalize_node`), making it straightforward to add human-in-the-loop approval checkpoints or branching sub-agents.

## 3. Shared Safeguards & Citation Gate
Both engines enforce:
- Hard step ceiling of **8 steps**.
- Configurable per-request **token budget** (default `24,000` tokens).
- **Non-crashing tool errors** returned as structured `{ error, recoverable: true }` JSON inside `functionResponse`.
- **Fetched-URL-only citations** verified programmatically by `enforceFetchedCitations()` in `src/server/agent/citations.ts`.
