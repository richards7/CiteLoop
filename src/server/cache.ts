interface CacheEntry<T> {
  value: T;
  expiresAt: number;
}

export class TTLCache<T> {
  private readonly store = new Map<string, CacheEntry<T>>();
  private hits = 0;
  private misses = 0;

  constructor(
    private readonly maxEntries = 200,
    private readonly ttlMs = 15 * 60 * 1000
  ) {}

  get(key: string): T | undefined {
    const normalized = key.trim().toLowerCase();
    const entry = this.store.get(normalized);
    if (!entry) {
      this.misses += 1;
      return undefined;
    }
    if (Date.now() > entry.expiresAt) {
      this.store.delete(normalized);
      this.misses += 1;
      return undefined;
    }
    // Refresh LRU order
    this.store.delete(normalized);
    this.store.set(normalized, entry);
    this.hits += 1;
    return entry.value;
  }

  set(key: string, value: T, customTtlMs?: number): void {
    const normalized = key.trim().toLowerCase();
    if (this.store.has(normalized)) {
      this.store.delete(normalized);
    } else if (this.store.size >= this.maxEntries) {
      const oldestKey = this.store.keys().next().value;
      if (oldestKey !== undefined) {
        this.store.delete(oldestKey);
      }
    }
    this.store.set(normalized, {
      value,
      expiresAt: Date.now() + (customTtlMs ?? this.ttlMs),
    });
  }

  clear(): void {
    this.store.clear();
    this.hits = 0;
    this.misses = 0;
  }

  get size(): number {
    this.pruneExpired();
    return this.store.size;
  }

  getStats() {
    this.pruneExpired();
    return {
      entries: this.store.size,
      hits: this.hits,
      misses: this.misses,
      ttlSeconds: Math.round(this.ttlMs / 1000),
    };
  }

  private pruneExpired(): void {
    const now = Date.now();
    for (const [k, entry] of this.store.entries()) {
      if (now > entry.expiresAt) {
        this.store.delete(k);
      }
    }
  }
}
