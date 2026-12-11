/**
 * Sanitizes environment variable values (strips whitespace and accidental
 * surrounding single/double quotes when copied from .env files into Secrets UI).
 */
export function sanitizeEnvValue(raw: string | undefined): string {
  if (!raw) return '';
  let val = raw.trim();
  while (
    val.length >= 2 &&
    ((val.startsWith('"') && val.endsWith('"')) ||
      (val.startsWith("'") && val.endsWith("'")))
  ) {
    val = val.slice(1, -1).trim();
  }
  return val;
}

const VALID_MODEL_REGEX = /^[a-z0-9][a-z0-9._-]{1,64}$/i;
const DEPRECATED_MODELS = new Set([
  'gemini-1.5-flash',
  'gemini-1.5-pro',
  'gemini-pro',
  'gemini-2.0-flash',
  'gemini-2.0-pro',
  'gemini-2.0-flash-thinking',
]);

export function resolveGeminiModel(
  raw: string | undefined,
  fallback = 'gemini-4-hydrogen'
): string {
  let cleaned = sanitizeEnvValue(raw);
  if (cleaned.startsWith('models/')) {
    cleaned = cleaned.slice('models/'.length).trim();
  }
  if (!cleaned || !VALID_MODEL_REGEX.test(cleaned) || DEPRECATED_MODELS.has(cleaned.toLowerCase())) {
    return fallback;
  }
  return cleaned;
}
