import {
  GoogleGenAI,
  ThinkingLevel,
  type GenerateContentParameters,
  type GenerateContentResponse,
} from '@google/genai';
import { resolveGeminiModel, sanitizeEnvValue } from '../env.ts';

export function getDefaultGeminiModel(): string {
  return resolveGeminiModel(process.env.AGENT_DEFAULT_MODEL, 'gemini-4-hydrogen');
}

export const DEFAULT_GEMINI_MODEL = getDefaultGeminiModel();

let cachedClient: GoogleGenAI | null = null;
let cachedKey = '';

const PLACEHOLDER_KEYS = new Set(['MY_GEMINI_API_KEY', 'MY_GEMINI_API_KEY1']);

export function getActiveGeminiKeySource(): 'GEMINI_API_KEY1' | 'GEMINI_API_KEY' | 'none' {
  const key1 = sanitizeEnvValue(process.env.GEMINI_API_KEY1);
  if (key1 && !PLACEHOLDER_KEYS.has(key1)) {
    return 'GEMINI_API_KEY1';
  }
  const keyDefault = sanitizeEnvValue(process.env.GEMINI_API_KEY);
  if (keyDefault && !PLACEHOLDER_KEYS.has(keyDefault)) {
    return 'GEMINI_API_KEY';
  }
  return 'none';
}

export function getSanitizedGeminiApiKey(): string {
  const key1 = sanitizeEnvValue(process.env.GEMINI_API_KEY1);
  if (key1 && !PLACEHOLDER_KEYS.has(key1)) {
    return key1;
  }
  return sanitizeEnvValue(process.env.GEMINI_API_KEY);
}

export function isGeminiConfigured(): boolean {
  return getActiveGeminiKeySource() !== 'none';
}

export function getGeminiClient(): GoogleGenAI {
  const apiKey = getSanitizedGeminiApiKey();
  if (!apiKey || PLACEHOLDER_KEYS.has(apiKey)) {
    throw new Error(
      'GEMINI_API_KEY1 / GEMINI_API_KEY is not configured. Please set GEMINI_API_KEY1 or GEMINI_API_KEY in Settings > Secrets.'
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

export function extractErrorText(err: unknown): string {
  if (err instanceof Error) {
    const anyErr = err as Error & { status?: number | string; code?: number | string };
    return `${anyErr.status ?? ''} ${anyErr.code ?? ''} ${err.message}`.trim();
  }
  if (typeof err === 'object' && err !== null) {
    try {
      return JSON.stringify(err);
    } catch {
      return String(err);
    }
  }
  return String(err);
}

export function isDailyQuotaError(err: unknown): boolean {
  const msg = extractErrorText(err).toLowerCase();
  return msg.includes('perday') || msg.includes('free_tier_requests');
}

export function isTransientError(err: unknown): boolean {
  if (isDailyQuotaError(err)) return false;
  const msg = extractErrorText(err).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('500') ||
    msg.includes('429') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded') ||
    msg.includes('timeout') ||
    msg.includes('econnreset') ||
    msg.includes('fetch failed') ||
    msg.includes('temporarily')
  );
}

export function isModelOverloadError(err: unknown): boolean {
  if (isDailyQuotaError(err)) return false;
  const msg = extractErrorText(err).toLowerCase();
  return (
    msg.includes('503') ||
    msg.includes('500') ||
    msg.includes('502') ||
    msg.includes('504') ||
    msg.includes('unavailable') ||
    msg.includes('high demand') ||
    msg.includes('overloaded')
  );
}

export function isQuotaExceededError(err: unknown): boolean {
  const msg = extractErrorText(err).toLowerCase();
  return (
    msg.includes('429') ||
    msg.includes('resource_exhausted') ||
    msg.includes('quota exceeded') ||
    msg.includes('perday') ||
    msg.includes('free_tier_requests')
  );
}

export function getFallbackModels(primaryModel: string): string[] {
  const normalized = primaryModel.trim().toLowerCase();
  // Keep fallback strictly within free-tier supported Gemini models from @google/genai
  if (normalized === 'gemini-3.5-flash-lite') {
    return ['gemini-4-hydrogen'];
  }
  return ['gemini-3.5-flash-lite'];
}

function adaptParamsForModel(
  params: GenerateContentParameters,
  targetModel: string
): GenerateContentParameters {
  const next: GenerateContentParameters = {
    ...params,
    model: targetModel,
  };
  // Gemini 3 models do not support ThinkingLevel.XHIGH; keep ThinkingLevel.LOW safe across all fallbacks
  if (
    targetModel.startsWith('gemini-3') &&
    next.config?.thinkingConfig?.thinkingLevel === ThinkingLevel.XHIGH
  ) {
    next.config = {
      ...next.config,
      thinkingConfig: {
        ...next.config.thinkingConfig,
        thinkingLevel: ThinkingLevel.LOW,
      },
    };
  }
  return next;
}

export interface RetryOptions {
  maxRetries?: number;
  baseDelayMs?: number;
  allowModelFallback?: boolean;
  invoker?: (params: GenerateContentParameters) => Promise<GenerateContentResponse>;
}

export async function generateContentWithRetry(
  params: GenerateContentParameters,
  maxRetriesOrOptions: number | RetryOptions = 3
): Promise<GenerateContentResponse> {
  const opts: RetryOptions =
    typeof maxRetriesOrOptions === 'number'
      ? { maxRetries: maxRetriesOrOptions }
      : maxRetriesOrOptions;

  const maxRetries = opts.maxRetries ?? 3;
  const baseDelayMs = opts.baseDelayMs ?? 700;
  const allowModelFallback = opts.allowModelFallback ?? true;
  const invoke =
    opts.invoker ??
    ((p: GenerateContentParameters) => getGeminiClient().models.generateContent(p));

  const primaryModel = resolveGeminiModel(params.model, getDefaultGeminiModel());
  const modelsToTry = allowModelFallback
    ? [primaryModel, ...getFallbackModels(primaryModel)]
    : [primaryModel];

  let lastError: unknown;

  for (let modelIdx = 0; modelIdx < modelsToTry.length; modelIdx += 1) {
    const candidateModel = modelsToTry[modelIdx];
    const isFallback = modelIdx > 0;
    const retriesForModel = isFallback ? Math.min(2, maxRetries) : maxRetries;
    const adaptedParams = adaptParamsForModel(params, candidateModel);

    for (let attempt = 0; attempt <= retriesForModel; attempt += 1) {
      try {
        return await invoke(adaptedParams);
      } catch (err) {
        lastError = err;
        // If per-model quota is exhausted (429), immediately try the next model's separate quota pool
        if (modelIdx < modelsToTry.length - 1 && isQuotaExceededError(err)) {
          console.warn(
            `[CiteLoop] Model "${candidateModel}" hit 429 quota; immediately switching to fallback model "${modelsToTry[modelIdx + 1]}".`
          );
          break;
        }
        if (attempt < retriesForModel && isTransientError(err)) {
          const jitter = Math.floor(Math.random() * Math.min(250, Math.max(10, baseDelayMs / 2)));
          const delayMs = baseDelayMs * Math.pow(2, attempt) + jitter;
          await new Promise((resolve) => setTimeout(resolve, delayMs));
          continue;
        }
        // If this model is overloaded (503 UNAVAILABLE) and another fallback model exists, switch models
        if (
          modelIdx < modelsToTry.length - 1 &&
          (isModelOverloadError(err) || isTransientError(err))
        ) {
          console.warn(
            `[CiteLoop] Model "${candidateModel}" unavailable after ${attempt + 1} attempts; falling back to "${modelsToTry[modelIdx + 1]}".`
          );
          break;
        }
        throw err;
      }
    }
  }

  throw lastError;
}

export function formatGeminiUserError(err: unknown): {
  message: string;
  code?: string;
  retryable: boolean;
} {
  const raw = err instanceof Error ? err.message : String(err);
  const lower = raw.toLowerCase();

  if (lower.includes('cancelled')) {
    return {
      message: 'Research run was cancelled by the user.',
      code: 'CANCELLED',
      retryable: false,
    };
  }
  if (
    lower.includes('403') ||
    lower.includes('permission_denied') ||
    lower.includes('api_key_invalid')
  ) {
    return {
      message:
        'Gemini API key was rejected (403 / invalid key). Please check GEMINI_API_KEY in Settings > Secrets.',
      code: 'PERMISSION_DENIED',
      retryable: false,
    };
  }
  if (lower.includes('429') || lower.includes('resource_exhausted')) {
    return {
      message:
        'Gemini API quota limit reached (429 RESOURCE_EXHAUSTED). Upgrade to a billing-enabled key in Settings > Secrets, wait for quota reset, or use Offline demo replay.',
      code: 'RESOURCE_EXHAUSTED',
      retryable: true,
    };
  }
  if (
    lower.includes('503') ||
    lower.includes('unavailable') ||
    lower.includes('high demand') ||
    lower.includes('overloaded')
  ) {
    return {
      message:
        'Gemini models are temporarily experiencing high demand (503 UNAVAILABLE), even after automatic retries and fallback to gemini-3.5-flash-lite. Please click Retry in a few seconds.',
      code: 'MODEL_UNAVAILABLE',
      retryable: true,
    };
  }
  if (lower.includes('unexpected model name format') || lower.includes('404')) {
    return {
      message:
        'Configured Gemini model name was rejected by the API. Remove quotes from AGENT_DEFAULT_MODEL or leave it unset to use gemini-4-hydrogen.',
      code: 'INVALID_MODEL',
      retryable: false,
    };
  }

  return {
    message: raw || 'An unexpected error occurred during research.',
    retryable: true,
  };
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
