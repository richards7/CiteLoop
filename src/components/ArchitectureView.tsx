import { ArrowRight, Play } from 'lucide-react';
import type { AgentEngine } from '../shared/types.ts';

interface ArchitectureViewProps {
  onLaunchInEngine: (engine: AgentEngine, sampleQuestion: string) => void;
}

const COMPARISON_ROWS = [
  {
    dimension: 'Control Flow',
    customReact: 'Imperative while (stepsUsed < maxSteps) loop with explicit break/synthesis guards.',
    stateGraph: 'Declarative directed graph: START -> agent_node <-> tools_node -> finalize_node -> END.',
  },
  {
    dimension: 'State Management',
    customReact: 'Mutable local variables (contents, fetchedPages, token totals) scoped to a single async function.',
    stateGraph: 'Immutable state patches merged after each node transition via StateGraph.compile().invoke().',
  },
  {
    dimension: 'Parallel Tool Calling',
    customReact: 'Promise.all across response.functionCalls inside the loop body; appends matching FunctionResponse parts.',
    stateGraph: 'Dedicated tools_node executes pendingToolCalls via Promise.all and routes conditionally back to agent_node.',
  },
  {
    dimension: 'Safeguard Enforcement',
    customReact: 'Inline checks for 8-step cap, token budget, and AbortSignal before and after each model turn.',
    stateGraph: 'Conditional edge routers divert execution to finalize_node whenever step_limit or token_budget triggers.',
  },
  {
    dimension: 'Best Use Case',
    customReact: 'Minimal overhead, easiest stack traces, zero framework abstraction for single-agent loops.',
    stateGraph: 'Clean extension point for human-in-the-loop checkpoints, branching sub-agents, or cycle inspection.',
  },
];

const SAFEGUARDS = [
  {
    name: 'Hard 8-Step Cap',
    detail: 'Server clamps maxSteps to 1..8. When reached, the agent halts tool calls and executes a single tool-free synthesis turn.',
  },
  {
    name: 'Per-Request Token Budget',
    detail: 'Tracks prompt + output + reasoning tokens from Gemini usageMetadata on every step (default 24,000 tokens). Exceeding the budget triggers final synthesis.',
  },
  {
    name: 'Non-Crashing Tool Errors',
    detail: 'Network timeouts, HTTP 4xx/5xx errors, invalid expressions, and blocked URLs return structured recoverable JSON to the LLM instead of crashing the stream.',
  },
  {
    name: 'Fetched-URL Citation Gate',
    detail: 'A server-side post-processor verifies every URL and bracketed citation against the session fetchedPages registry, stripping any uncited or unfetched links.',
  },
  {
    name: 'Public-Web Fetch Guard',
    detail: 'fetch_page validates http/https schemes, resolves DNS before connecting, blocks private/loopback/metadata IP ranges, and re-validates redirects.',
  },
  {
    name: 'TTL Query & Page Cache',
    detail: 'Repeated web_search queries and fetch_page URLs hit a 15-minute LRU-bounded in-memory cache, reducing latency and external calls.',
  },
];

const BENCHMARK_QUESTION =
  'Compare the memory safety approaches of Rust and Go, and calculate the percentage difference between their first stable release years relative to 2026.';

export function ArchitectureView({ onLaunchInEngine }: ArchitectureViewProps) {
  return (
    <div className="mx-auto max-w-[1200px] px-4 py-8 sm:px-6">
      <div>
        <h1 className="text-2xl font-bold tracking-tight text-slate-900">
          Loop Architecture Comparison
        </h1>
        <p className="mt-1.5 max-w-3xl text-sm leading-relaxed text-slate-600">
          CiteLoop implements the agent loop from scratch without any prebuilt executor, and also provides a
          declarative LangGraph-style StateGraph runtime sharing the exact same native Gemini tools,
          safeguards, and SSE event stream.
        </p>
      </div>

      {/* Visual Flow Comparison */}
      <div className="mt-8 grid grid-cols-1 gap-6 lg:grid-cols-2">
        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <div className="text-xs font-medium text-blue-700">
              Engine 01 · Imperative Loop
            </div>
            <h2 className="mt-1 text-lg font-semibold text-slate-900">
              Custom ReAct Loop
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              Direct asynchronous loop calling Gemini with native FunctionDeclarations, running tool batches in
              parallel, feeding FunctionResponse parts back, and enforcing limits inline.
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-xs text-slate-800">
              <span className="rounded bg-white px-2.5 py-1.5 border border-slate-200">
                User Prompt
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span className="rounded bg-white px-2.5 py-1.5 border border-blue-200 text-blue-800 font-medium">
                while (step &lt; 8)
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span className="rounded bg-white px-2.5 py-1.5 border border-slate-200">
                Promise.all(tools)
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span className="rounded bg-white px-2.5 py-1.5 border border-emerald-200 text-emerald-800 font-medium">
                Citation Audit
              </span>
            </div>
          </div>

          <div className="mt-6">
            <button
              type="button"
              onClick={() => onLaunchInEngine('custom-react', BENCHMARK_QUESTION)}
              className="inline-flex items-center gap-2 rounded-lg bg-slate-900 px-4 py-2 text-xs font-medium text-white transition-colors hover:bg-slate-800 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Run Sample in Custom ReAct</span>
            </button>
          </div>
        </div>

        <div className="flex flex-col justify-between rounded-xl border border-slate-200 bg-white p-6">
          <div>
            <div className="text-xs font-medium text-slate-500">
              Engine 02 · Declarative Graph Extension
            </div>
            <h2 className="mt-1 text-lg font-semibold text-slate-900">
              State-Graph Engine (LangGraph Pattern)
            </h2>
            <p className="mt-1.5 text-sm leading-relaxed text-slate-600">
              Models the exact same ReAct cycle as explicit graph nodes with conditional edge routers and
              immutable state updates merged after each node execution.
            </p>

            <div className="mt-5 flex flex-wrap items-center gap-2 rounded-lg border border-slate-200 bg-slate-50 p-4 font-mono text-xs text-slate-800">
              <span className="rounded bg-white px-2.5 py-1.5 border border-blue-200 text-blue-800 font-medium">
                agent_node
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span className="rounded bg-white px-2.5 py-1.5 border border-slate-200">
                tools_node
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span className="rounded bg-white px-2.5 py-1.5 border border-amber-200 text-amber-800">
                finalize_node
              </span>
              <ArrowRight className="h-3.5 w-3.5 text-slate-400" aria-hidden="true" />
              <span className="rounded bg-white px-2.5 py-1.5 border border-emerald-200 text-emerald-800 font-medium">
                END + Audit
              </span>
            </div>
          </div>

          <div className="mt-6">
            <button
              type="button"
              onClick={() => onLaunchInEngine('state-graph', BENCHMARK_QUESTION)}
              className="inline-flex items-center gap-2 rounded-lg border border-slate-300 bg-white px-4 py-2 text-xs font-medium text-slate-900 transition-colors hover:bg-slate-50 cursor-pointer"
            >
              <Play className="h-3.5 w-3.5" aria-hidden="true" />
              <span>Run Sample in State Graph</span>
            </button>
          </div>
        </div>
      </div>

      {/* Comparison Matrix */}
      <div className="mt-8 overflow-hidden rounded-xl border border-slate-200 bg-white">
        <div className="border-b border-slate-200 px-6 py-4">
          <h2 className="text-base font-semibold text-slate-900">
            Side-by-Side Architectural Trade-Offs
          </h2>
        </div>
        <div className="overflow-x-auto">
          <table className="w-full text-left text-sm">
            <thead className="border-b border-slate-200 bg-slate-50 text-xs font-medium text-slate-500">
              <tr>
                <th className="px-6 py-3 w-44">Dimension</th>
                <th className="px-6 py-3">Custom ReAct Loop</th>
                <th className="px-6 py-3">State-Graph Engine</th>
              </tr>
            </thead>
            <tbody className="divide-y divide-slate-200">
              {COMPARISON_ROWS.map((row) => (
                <tr key={row.dimension}>
                  <td className="px-6 py-4 align-top font-medium text-slate-900">
                    {row.dimension}
                  </td>
                  <td className="px-6 py-4 align-top text-slate-600 leading-relaxed">
                    {row.customReact}
                  </td>
                  <td className="px-6 py-4 align-top text-slate-600 leading-relaxed">
                    {row.stateGraph}
                  </td>
                </tr>
              ))}
            </tbody>
          </table>
        </div>
      </div>

      {/* Safeguards Grid */}
      <div className="mt-8">
        <h2 className="text-base font-semibold text-slate-900">
          Verified Runtime Safeguards
        </h2>
        <div className="mt-4 grid grid-cols-1 gap-4 md:grid-cols-2 lg:grid-cols-3">
          {SAFEGUARDS.map((item) => (
            <div
              key={item.name}
              className="rounded-xl border border-slate-200 bg-white p-5"
            >
              <h3 className="text-sm font-semibold text-slate-900">{item.name}</h3>
              <p className="mt-1.5 text-xs leading-relaxed text-slate-600">
                {item.detail}
              </p>
            </div>
          ))}
        </div>
      </div>
    </div>
  );
}
