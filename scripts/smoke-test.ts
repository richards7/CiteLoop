/**
 * Quick CLI smoke test against a running CiteLoop server (default http://localhost:3000).
 * Usage: npx tsx scripts/smoke-test.ts
 */

const BASE_URL = process.env.CITELOOP_URL || 'http://localhost:3000';

async function main() {
  console.log(`Checking ${BASE_URL}/api/health ...`);
  const healthRes = await fetch(`${BASE_URL}/api/health`);
  if (!healthRes.ok) {
    throw new Error(`Health check failed with HTTP ${healthRes.status}`);
  }
  const health = await healthRes.json();
  console.log('Health:', health);

  console.log('Testing calculator tool ...');
  const calcRes = await fetch(`${BASE_URL}/api/tools/test`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      tool: 'calculator',
      args: { expression: '(8 - 3) / 8 * 100' },
    }),
  });
  const calc = await calcRes.json();
  console.log('Calculator:', calc.summary);

  console.log('Testing SSE stream (offline demo mode) ...');
  const sseRes = await fetch(`${BASE_URL}/api/research/stream`, {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: JSON.stringify({
      question: 'How does a custom ReAct research loop enforce citations?',
      engine: 'custom-react',
      demoMode: true,
    }),
  });
  if (!sseRes.ok) {
    throw new Error(`SSE stream failed with HTTP ${sseRes.status}`);
  }
  const sseText = await sseRes.text();
  const hasFinal = sseText.includes('event: final_answer');
  console.log('SSE stream delivered final_answer:', hasFinal);
  if (!hasFinal) {
    throw new Error('SSE stream did not emit final_answer event');
  }
  console.log('Smoke test passed.');
}

main().catch((err) => {
  console.error('Smoke test failed:', err);
  process.exit(1);
});
