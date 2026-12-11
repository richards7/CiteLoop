import { GoogleGenAI, type GenerateContentParameters, type GenerateContentResponse } from '@google/genai';
import { resolveGeminiModel, sanitizeEnvValue } from '../env.ts';

export function getDefaultGeminiModel(): string {
  return resolveGeminiModel(process.env.AGENT_DEFAULT_MODEL, 'gemini-4-hydrogen');
}

export const DEFAULT_GEMINI_MODEL = getDefaultGeminiModel();

let cachedClient: GoogleGenAI | null = null;
let cachedKey = '';

export function getSanitizedGeminiApiKey(): string {
  return sanitizeEnvValue(process.env.GEMINI_API_KEY);
}

export function isGeminiConfigured(): boolean {
  const key = getSanitizedGeminiApiKey();
  return Boolean(key && key !== 'MY_GEMINI_API_KEY');
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = getSanitizedGeminiApiKey();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_API_KEY is not configured. Please set GEMINI_API_KEY in your environment or Settings > Secrets panel.'
    );
  }

  if (!cachedClient || cachedKey !== apiKey) {
    cachedClient = new GoogleGenAI({
      apiKey,
      httpOptions: {
        headers: {
          'User-Agent': 'aistudio-build',
        },
      },
    });
    cachedKey = apiKey;
  }
  return cachedClient;
}

function isTransientError(err: unknown): boolean {
  const msg = err instanceof Error ? err.message.toLowerCase() : String(err).toLowerCase();
  if (msg.includes('perday') || msg.includes('free_tier_requests')) {
    return false;
  }
  return (
    msg.includes('429') ||
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('unavailable') ||
    msg.includes('timeout') ||
    msg.includes('econnreset')
  );
}

export async function generateContentWithRetry(
  params: GenerateContentParameters,
  maxRetries = 2
): Promise<GenerateContentResponse> {
  const ai = getGeminiClient();
  const safeParams: GenerateContentParameters = {
    ...params,
    model: resolveGeminiModel(params.model, getDefaultGeminiModel()),
  };
  let lastError: unknown;

  for (let attempt = 0; attempt <= maxRetries; attempt += 1) {
    try {
      return await ai.models.generateContent(safeParams);
    } catch (err) {
      lastError = err;
      if (attempt < maxRetries && isTransientError(err)) {
        const delayMs = 600 * Math.pow(2, attempt);
        await new Promise((resolve) => setTimeout(resolve, delayMs));
        continue;
      }
      throw err;
    }
  }

  throw lastError;
}

export async function embedTextWithGemini(text: string): Promise<number[] | null> {
  if (!isGeminiConfigured()) return null;
  try {
    const ai = getGeminiClient();
    const result = await ai.models.embedContent({
      model: 'gemini-embedding-2',
      contents: [text],
    });
    const values = result.embeddings?.[0]?.values;
    if (Array.isArray(values) && values.length > 0) {
      return values;
    }
    return null;
  } catch {
    return null;
  }
}
