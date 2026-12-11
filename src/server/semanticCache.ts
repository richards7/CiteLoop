import type { FinalAnswerPayload } from '../shared/types.ts';
import { embedTextWithGemini } from './agent/geminiClient.ts';

export type EmbeddingProvider = (text: string) => Promise<number[] | null>;

export interface SemanticCacheEntry {
  id: string;
  question: string;
  normalizedQuestion: string;
  scope: 'live' | 'demo';
  embedding: number[] | null;
  lexicalWeights: Map<string, number>;
  payload: FinalAnswerPayload;
  createdAt: number;
  expiresAt: number;
}

export interface SemanticCacheMatch {
  entry: SemanticCacheEntry;
  similarity: number;
  method: 'embedding' | 'lexical' | 'exact';
}

const STOPWORDS = new Set([
  'a', 'an', 'the', 'is', 'are', 'was', 'were', 'be', 'been', 'being',
  'of', 'in', 'to', 'for', 'with', 'on', 'at', 'by', 'from', 'about',
  'as', 'into', 'like', 'through', 'after', 'over', 'between', 'out',
  'against', 'during', 'without', 'before', 'under', 'around', 'among',
  'and', 'or', 'but', 'if', 'then', 'than', 'so', 'that', 'this', 'these',
  'those', 'it', 'its', 'they', 'them', 'their', 'what', 'which', 'who',
  'whom', 'whose', 'where', 'when', 'why', 'how', 'do', 'does', 'did',
  'can', 'could', 'should', 'would', 'will', 'shall', 'may', 'might',
  'please', 'tell', 'me', 'explain', 'give', 'show', 'find', 'get',
  'using', 'use', 'also', 'just', 'very', 'more', 'most',
]);

const SYNONYM_MAP: Record<string, string> = {
  compute: 'calculate',
  computing: 'calculate',
  calculation: 'calculate',
  calculations: 'calculate',
  math: 'calculate',
  divide: 'divided',
  dividing: 'divided',
  ratio: 'percentage',
  percent: 'percentage',
  pct: 'percentage',
  differ: 'compare',
  difference: 'compare',
  differences: 'compare',
  versus: 'compare',
  vs: 'compare',
  comparison: 'compare',
  launch: 'release',
  launched: 'release',
  released: 'release',
  releases: 'release',
  introduced: 'release',
  created: 'release',
  origin: 'release',
  years: 'year',
  sse: 'server-sent-events',
  websockets: 'websocket',
  reconnecting: 'reconnection',
  reconnect: 'reconnection',
  work: 'works',
  working: 'works',
  overview: 'summary',
  describe: 'summary',
};

function stemToken(token: string): string {
  if (token in SYNONYM_MAP) return SYNONYM_MAP[token];
  if (token.length > 5 && token.endsWith('ing')) return token.slice(0, -3);
  if (token.length > 4 && token.endsWith('ed')) return token.slice(0, -2);
  if (token.length > 4 && token.endsWith('es')) return token.slice(0, -2);
  if (token.length > 3 && token.endsWith('s') && !token.endsWith('ss')) {
    return token.slice(0, -1);
  }
  return token;
}

export function normalizeQuestionText(question: string): string {
  return question
    .toLowerCase()
    .replace(/server[\s-]+sent[\s-]+events?/g, 'server-sent-events')
    .replace(/(\d),(\d{3})(?!\d)/g, '$1$2')
    .replace(/[^a-z0-9\-/+*^%.\s]/g, ' ')
    .replace(/\s+/g, ' ')
    .trim();
}

export function buildLexicalVector(question: string): Map<string, number> {
  const normalized = normalizeQuestionText(question);
  const rawTokens = normalized.split(' ').filter(Boolean);
  const filtered: string[] = [];

  for (const t of rawTokens) {
    if (STOPWORDS.has(t)) continue;
    const stemmed = stemToken(t);
    if (!STOPWORDS.has(stemmed)) {
      filtered.push(stemmed);
    }
  }

  const weights = new Map<string, number>();
  for (const tok of filtered) {
    const isNumeric = /\d/.test(tok);
    const weight = isNumeric ? 2.2 : 1.0;
    weights.set(`w:${tok}`, (weights.get(`w:${tok}`) ?? 0) + weight);
  }

  // Add word bigrams for phrasing structure
  for (let i = 0; i < filtered.length - 1; i += 1) {
    const bg = `b:${filtered[i]}_${filtered[i + 1]}`;
    weights.set(bg, (weights.get(bg) ?? 0) + 0.65);
  }

  // Add character 4-grams for morphological tolerance
  const joined = filtered.join(' ');
  for (let i = 0; i <= joined.length - 4; i += 1) {
    const gram = joined.slice(i, i + 4);
    if (gram.trim().length < 3) continue;
    weights.set(`c:${gram}`, (weights.get(`c:${gram}`) ?? 0) + 0.15);
  }

  return weights;
}

export function cosineSimilarityDense(a: number[], b: number[]): number {
  if (a.length !== b.length || a.length === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (let i = 0; i < a.length; i += 1) {
    dot += a[i] * b[i];
    magA += a[i] * a[i];
    magB += b[i] * b[i];
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

export function cosineSimilaritySparse(
  a: Map<string, number>,
  b: Map<string, number>
): number {
  if (a.size === 0 || b.size === 0) return 0;
  let dot = 0;
  let magA = 0;
  let magB = 0;
  for (const [k, v] of a.entries()) {
    magA += v * v;
    const bv = b.get(k);
    if (bv !== undefined) dot += v * bv;
  }
  for (const v of b.values()) {
    magB += v * v;
  }
  if (magA === 0 || magB === 0) return 0;
  return dot / (Math.sqrt(magA) * Math.sqrt(magB));
}

/**
 * Extracts explicit numeric literals so two math questions with different numbers
 * (e.g., "24000 / 8" vs "12000 / 4") do not falsely collide in the semantic cache.
 */
function extractNumericSignature(question: string): string {
  const cleaned = question.replace(/(\d),(\d{3})(?!\d)/g, '$1$2');
  const matches = cleaned.match(/\b\d+(?:\.\d+)?\b/g);
  if (!matches) return '';
  return Array.from(new Set(matches)).sort().join('|');
}

export class SemanticAnswerCache {
  private readonly entries: SemanticCacheEntry[] = [];
  private hits = 0;
  private misses = 0;

  constructor(
    private readonly options: {
      maxEntries?: number;
      ttlMs?: number;
      embeddingThreshold?: number;
      lexicalThreshold?: number;
      embedder?: EmbeddingProvider;
    } = {}
  ) {}

  private get maxEntries(): number {
    return this.options.maxEntries ?? 100;
  }

  private get ttlMs(): number {
    return this.options.ttlMs ?? 30 * 60 * 1000;
  }

  public get embeddingThreshold(): number {
    return this.options.embeddingThreshold ?? 0.85;
  }

  private get lexicalThreshold(): number {
    return this.options.lexicalThreshold ?? 0.62;
  }

  private get embedder(): EmbeddingProvider {
    return this.options.embedder ?? embedTextWithGemini;
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (let i = this.entries.length - 1; i >= 0; i -= 1) {
      if (now > this.entries[i].expiresAt) {
        this.entries.splice(i, 1);
      }
    }
  }

  async lookup(
    question: string,
    scope: 'live' | 'demo'
  ): Promise<SemanticCacheMatch | null> {
    this.pruneExpired();
    const scopedEntries = this.entries.filter((e) => e.scope === scope);
    if (scopedEntries.length === 0) {
      this.misses += 1;
      return null;
    }

    const normalized = normalizeQuestionText(question);
    const queryNumbers = extractNumericSignature(question);

    // 1. Fast exact normalized match
    for (let i = scopedEntries.length - 1; i >= 0; i -= 1) {
      const entry = scopedEntries[i];
      if (entry.normalizedQuestion === normalized) {
        this.promoteEntry(entry);
        this.hits += 1;
        return { entry, similarity: 1, method: 'exact' };
      }
    }

    // 2. Semantic match using Gemini dense embeddings (primary) + lexical similarity (fallback)
    const queryEmbedding = await this.embedder(question);
    const queryLexical = buildLexicalVector(question);

    let bestMatch: SemanticCacheMatch | null = null;

    for (const entry of scopedEntries) {
      // Prevent false hits when explicit numbers differ (e.g. "24000 / 8" vs "100 / 5")
      const entryNumbers = extractNumericSignature(entry.question);
      if (queryNumbers && entryNumbers && queryNumbers !== entryNumbers) {
        continue;
      }

      if (queryEmbedding && entry.embedding) {
        const sim = cosineSimilarityDense(queryEmbedding, entry.embedding);
        if (
          sim >= this.embeddingThreshold &&
          (!bestMatch || sim > bestMatch.similarity)
        ) {
          bestMatch = { entry, similarity: sim, method: 'embedding' };
        }
      } else {
        const lexSim = cosineSimilaritySparse(queryLexical, entry.lexicalWeights);
        if (
          lexSim >= this.lexicalThreshold &&
          (!bestMatch || lexSim > bestMatch.similarity)
        ) {
          bestMatch = { entry, similarity: lexSim, method: 'lexical' };
        }
      }
    }

    if (bestMatch) {
      this.promoteEntry(bestMatch.entry);
      this.hits += 1;
      return bestMatch;
    }

    this.misses += 1;
    return null;
  }

  async store(
    question: string,
    scope: 'live' | 'demo',
    payload: FinalAnswerPayload
  ): Promise<void> {
    this.pruneExpired();
    const normalized = normalizeQuestionText(question);
    const embedding = await this.embedder(question);
    const lexicalWeights = buildLexicalVector(question);

    // Replace existing exact entry in same scope if present
    const existingIdx = this.entries.findIndex(
      (e) => e.scope === scope && e.normalizedQuestion === normalized
    );
    if (existingIdx !== -1) {
      this.entries.splice(existingIdx, 1);
    } else if (this.entries.length >= this.maxEntries) {
      this.entries.shift(); // LRU eviction
    }

    const now = Date.now();
    this.entries.push({
      id: `sem-${now}-${Math.random().toString(36).slice(2, 7)}`,
      question: question.trim(),
      normalizedQuestion: normalized,
      scope,
      embedding,
      lexicalWeights,
      payload,
      createdAt: now,
      expiresAt: now + this.ttlMs,
    });
  }

  private promoteEntry(entry: SemanticCacheEntry): void {
    const idx = this.entries.indexOf(entry);
    if (idx !== -1 && idx !== this.entries.length - 1) {
      this.entries.splice(idx, 1);
      this.entries.push(entry);
    }
  }

  clear(): void {
    this.entries.length = 0;
    this.hits = 0;
    this.misses = 0;
  }

  listEntries() {
    this.pruneExpired();
    return this.entries.map((e) => ({
      id: e.id,
      question: e.question,
      scope: e.scope,
      hasEmbedding: Boolean(e.embedding),
      citationsCount: e.payload.citations.length,
      createdAt: new Date(e.createdAt).toISOString(),
    }));
  }

  getStats() {
    this.pruneExpired();
    return {
      entries: this.entries.length,
      hits: this.hits,
      misses: this.misses,
      threshold: this.embeddingThreshold,
      ttlSeconds: Math.round(this.ttlMs / 1000),
    };
  }
}

export const semanticAnswerCache = new SemanticAnswerCache();
