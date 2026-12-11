/**
 * Comprehensive live end-to-end verification script testing EVERY scenario
 * against the running CiteLoop server at http://localhost:3000.
 *
 * Usage: npx tsx scripts/verify-all-cases.ts
 */

import type { FinalAnswerPayload, ResearchSSEEvent } from '../src/shared/types.ts';

const BASE = process.env.CITELOOP_URL || 'http://localhost:3000';

async function runSSE(body: Record<string, unknown>): Promise<{
  events: ResearchSSEEvent[];
  finalAnswer: FinalAnswerPayload | null;
  errorEvent: string | null;
}> {
  const res = await fetch(`${BASE}/api/research/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json', Accept: 'text/event-stream' },
    body: JSON.stringify(body),
  });
  if (!res.ok) {
    const errText = await res.text();
    throw new Error(`HTTP ${res.status}: ${errText}`);
  }
  const text = await res.text();
  const events: ResearchSSEEvent[] = [];
  let finalAnswer: FinalAnswerPayload | null = null;
  let errorEvent: string | null = null;

  for (const block of text.split(/\n\n+/)) {
    const dataLines = block
      .split(/\r?\n/)
      .filter((l) => l.startsWith('data:'))
      .map((l) => l.slice(5).trimStart());
    if (dataLines.length === 0) continue;
    const ev = JSON.parse(dataLines.join('\n')) as ResearchSSEEvent;
    events.push(ev);
    if (ev.type === 'final_answer') finalAnswer = ev.payload;
    if (ev.type === 'error') errorEvent = ev.message;
  }

  return { events, finalAnswer, errorEvent };
}

async function main() {
  // Clear caches first for a clean deterministic run
  await fetch(`${BASE}/api/cache/clear`, { method: 'POST' });

  // 1. Health & sanitized model check
  const health = (await (await fetch(`${BASE}/api/health`)).json()) as {
    status: string;
    model: string;
    geminiConfigured: boolean;
    searchProvider: string;
  };
  console.log('\n[1] Health:', JSON.stringify(health));
  if (health.model.includes('"') || health.model.includes("'")) {
    throw new Error(`Model still contains quotes: ${health.model}`);
  }

  // 2. Direct tool endpoint checks (calculator valid + error, SSRF block, web_search + cache hit)
  const calcOk = await (
    await fetch(`${BASE}/api/tools/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'calculator', args: { expression: '(35 - 11) / 11 * 100' } }),
    })
  ).json();
  const calcErr = await (
    await fetch(`${BASE}/api/tools/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'calculator', args: { expression: '10 / 0' } }),
    })
  ).json();
  const ssrfBlock = await (
    await fetch(`${BASE}/api/tools/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'fetch_page', args: { url: 'http://127.0.0.1:3000' } }),
    })
  ).json();
  const search1 = await (
    await fetch(`${BASE}/api/tools/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'web_search', args: { query: 'Server-Sent Events MDN', max_results: 3 } }),
    })
  ).json();
  const search2 = await (
    await fetch(`${BASE}/api/tools/test`, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify({ tool: 'web_search', args: { query: 'Server-Sent Events MDN', max_results: 3 } }),
    })
  ).json();

  console.log('[2] Direct Tools:', {
    calcOk: calcOk.summary,
    calcErr: calcErr.status + ' -> ' + calcErr.summary,
    ssrfBlock: ssrfBlock.status + ' -> ' + ssrfBlock.summary,
    search1: search1.summary,
    search2Cached: search2.cached,
  });
  if (calcErr.status !== 'error' || ssrfBlock.status !== 'error' || !search2.cached) {
    throw new Error('Direct tool verification failed');
  }

  // 3. Check A + B: Live Custom ReAct Loop + 3 tools + fetched-URL citations
  const originalQuestion =
    'Compare the official release years of Python and Rust, read their Wikipedia or official overview pages, and calculate how many years apart they were released and what percentage older Python is relative to 2026.';
  const runA = await runSSE({
    question: originalQuestion,
    engine: 'custom-react',
    maxSteps: 8,
    tokenBudget: 24000,
  });
  if (runA.errorEvent || !runA.finalAnswer) {
    throw new Error(`Check A failed: ${runA.errorEvent ?? 'no final answer'}`);
  }
  const toolsUsedA = new Set(
    runA.events.filter((e) => e.type === 'tool_call').map((e) => e.name)
  );
  const fetchedSetA = new Set(runA.finalAnswer.fetchedPages.map((p) => p.finalUrl));
  const allCitationsFetched = runA.finalAnswer.citations.every((c) => fetchedSetA.has(c.url));
  console.log('[3] Check A+B (Live Custom ReAct):', {
    stepsUsed: runA.finalAnswer.stepsUsed,
    totalTokens: runA.finalAnswer.tokenUsage.totalTokens,
    toolsUsed: Array.from(toolsUsedA),
    citations: runA.finalAnswer.citations.length,
    allCitationsFetched,
    durationMs: runA.finalAnswer.durationMs,
  });
  if (!allCitationsFetched || runA.finalAnswer.citations.length === 0) {
    throw new Error('Citation check failed on Check A+B');
  }

  // 4. Semantic Cache Check: Rephrased version of Check A must hit semantic cache with 0 LLM tokens!
  const paraphrasedQuestion =
    'When were Python and Rust first launched? Read their overview pages and compute the gap in years between their releases plus Python age percentage advantage in 2026.';
  const runSem = await runSSE({
    question: paraphrasedQuestion,
    engine: 'custom-react',
    maxSteps: 8,
    tokenBudget: 24000,
  });
  if (runSem.errorEvent || !runSem.finalAnswer) {
    throw new Error(`Semantic cache check failed: ${runSem.errorEvent}`);
  }
  console.log('[4] Semantic Cache Hit (Paraphrased Question):', {
    semanticCacheHit: runSem.finalAnswer.semanticCacheHit,
    similarity: runSem.finalAnswer.semanticSimilarity,
    method: runSem.finalAnswer.semanticMatchMethod,
    stepsUsed: runSem.finalAnswer.stepsUsed,
    totalTokens: runSem.finalAnswer.tokenUsage.totalTokens,
    durationMs: runSem.finalAnswer.durationMs,
    matchedQuestion: runSem.finalAnswer.matchedQuestion?.slice(0, 60) + '...',
  });
  if (
    !runSem.finalAnswer.semanticCacheHit ||
    runSem.finalAnswer.tokenUsage.totalTokens !== 0 ||
    runSem.finalAnswer.stepsUsed !== 0
  ) {
    throw new Error('Expected semantic cache hit with 0 LLM tokens and 0 agent steps!');
  }

  // 5. Check D: Graceful Tool Error Recovery
  const runD = await runSSE({
    question:
      'Fetch http://127.0.0.1/secret and http://example.invalid/missing-page, report why they failed, and instead search and fetch the Wikipedia page for HTTP 404 to explain what a 404 status means.',
    engine: 'custom-react',
    maxSteps: 8,
    tokenBudget: 24000,
    bypassCache: true,
  });
  if (runD.errorEvent || !runD.finalAnswer) {
    throw new Error(`Check D failed: ${runD.errorEvent}`);
  }
  const errorResultsD = runD.events.filter(
    (e) => e.type === 'tool_result' && e.status === 'error'
  );
  console.log('[5] Check D (Tool Error Recovery):', {
    stepsUsed: runD.finalAnswer.stepsUsed,
    recoveredToolErrors: errorResultsD.length,
    citations: runD.finalAnswer.citations.length,
    stopReason: runD.finalAnswer.stopReason,
  });
  if (errorResultsD.length === 0 || runD.finalAnswer.citations.length === 0) {
    throw new Error('Check D expected recoverable tool error(s) and cited final recovery');
  }

  // 6. Check E: Step-limit safeguard enforcement (maxSteps = 2)
  const runE = await runSSE({
    question:
      'Research and compare PostgreSQL, MySQL, SQLite, DuckDB, and ClickHouse by searching and fetching a separate primary documentation page for every single one of those 5 databases.',
    engine: 'custom-react',
    maxSteps: 2,
    tokenBudget: 12000,
    bypassCache: true,
  });
  if (runE.errorEvent || !runE.finalAnswer) {
    throw new Error(`Check E failed: ${runE.errorEvent}`);
  }
  const safeguardFired = runE.events.some((e) => e.type === 'safeguard_triggered');
  console.log('[6] Check E (Step/Token Safeguard):', {
    stepsUsed: runE.finalAnswer.stepsUsed,
    maxSteps: runE.finalAnswer.maxSteps,
    stopReason: runE.finalAnswer.stopReason,
    safeguardFired,
    answerLength: runE.finalAnswer.answer.length,
  });
  if (!safeguardFired && runE.finalAnswer.stepsUsed > 2) {
    throw new Error('Check E failed to enforce maxSteps=2');
  }

  // 7. Check F: State-Graph Engine live execution
  const runF = await runSSE({
    question: 'What is WebAssembly (Wasm) and what is 1024 * 64?',
    engine: 'state-graph',
    maxSteps: 6,
    tokenBudget: 24000,
    bypassCache: true,
  });
  if (runF.errorEvent || !runF.finalAnswer) {
    throw new Error(`Check F failed: ${runF.errorEvent}`);
  }
  const graphNodes = Array.from(
    new Set(
      runF.events
        .filter((e) => e.type === 'step_started' || e.type === 'step_completed')
        .map((e) => e.nodeName)
        .filter(Boolean)
    )
  );
  console.log('[7] Check F (State-Graph Engine):', {
    engine: runF.finalAnswer.engine,
    stepsUsed: runF.finalAnswer.stepsUsed,
    graphNodes,
    citations: runF.finalAnswer.citations.length,
  });
  if (runF.finalAnswer.engine !== 'state-graph' || !graphNodes.includes('agent_node')) {
    throw new Error('Check F failed State-Graph verification');
  }

  const finalCacheStats = await (await fetch(`${BASE}/api/cache/stats`)).json();
  console.log('\n[8] Final Cache Stats:', finalCacheStats);
  console.log('\nALL 7 LIVE END-TO-END TEST CASES PASSED!');
}

main().catch((err) => {
  console.error('\nVERIFICATION FAILED:', err);
  process.exit(1);
});
