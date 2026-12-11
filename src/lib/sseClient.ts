import type { ResearchRequestPayload, ResearchSSEEvent } from '../shared/types.ts';

export async function streamResearchSSE(
  payload: ResearchRequestPayload,
  onEvent: (event: ResearchSSEEvent) => void,
  signal: AbortSignal
): Promise<void> {
  const response = await fetch('/api/research/stream', {
    method: 'POST',
    headers: {
      'Content-Type': 'application/json',
      Accept: 'text/event-stream',
    },
    body: JSON.stringify(payload),
    signal,
  });

  if (!response.ok) {
    let errorMessage = `Request failed with HTTP ${response.status}`;
    let errorCode: string | undefined;
    try {
      const data = (await response.json()) as { error?: string; code?: string };
      if (data.error) errorMessage = data.error;
      if (data.code) errorCode = data.code;
    } catch {
      // ignore non-JSON error bodies
    }
    onEvent({ type: 'error', message: errorMessage, code: errorCode });
    return;
  }

  const reader = response.body?.getReader();
  if (!reader) {
    onEvent({ type: 'error', message: 'Browser could not open response stream.' });
    return;
  }

  const decoder = new TextDecoder('utf-8');
  let buffer = '';

  const flushBlock = (block: string) => {
    const lines = block.split(/\r?\n/);
    const dataLines: string[] = [];
    for (const line of lines) {
      if (line.startsWith('data:')) {
        dataLines.push(line.slice(5).trimStart());
      }
    }
    if (dataLines.length === 0) return;
    const rawJson = dataLines.join('\n');
    try {
      const parsed = JSON.parse(rawJson) as ResearchSSEEvent;
      onEvent(parsed);
    } catch {
      // ignore malformed keepalive frames
    }
  };

  while (true) {
    const { done, value } = await reader.read();
    if (done) break;
    buffer += decoder.decode(value, { stream: true });

    let sepIndex = buffer.indexOf('\n\n');
    while (sepIndex !== -1) {
      const block = buffer.slice(0, sepIndex);
      buffer = buffer.slice(sepIndex + 2);
      if (block.trim()) {
        flushBlock(block);
      }
      sepIndex = buffer.indexOf('\n\n');
    }
  }

  if (buffer.trim()) {
    flushBlock(buffer);
  }
}
