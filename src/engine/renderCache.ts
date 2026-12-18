export interface ByteBudgetCacheStats {
  entries: number;
  totalBytes: number;
  maxEntries: number;
  maxBytes: number;
  hits: number;
  misses: number;
  evictions: number;
}

interface CacheNode<T> {
  value: T;
  bytes: number;
}

/**
 * Memory-bounded LRU cache using Map insertion-order tracking.
 * Calling `get()` promotes hits to most-recently-used; `set()` evicts oldest entries
 * whenever entry count or cumulative byte budget exceeds configured limits.
 */
export class ByteBudgetLruCache<T> {
  private map = new Map<string, CacheNode<T>>();
  private totalBytes = 0;
  private hits = 0;
  private misses = 0;
  private evictions = 0;
  private readonly maxEntries: number;
  private readonly maxBytes: number;
  private readonly maxEntryBytes: number;
  private readonly onEvict?: (value: T, key: string) => void;
  private readonly onBudgetChange?: () => void;

  constructor(options: {
    maxEntries: number;
    maxBytes: number;
    maxEntryBytes?: number;
    onEvict?: (value: T, key: string) => void;
    onBudgetChange?: () => void;
  }) {
    this.maxEntries = Math.max(1, Math.floor(options.maxEntries));
    this.maxBytes = Math.max(1024, Math.floor(options.maxBytes));
    this.maxEntryBytes =
      options.maxEntryBytes !== undefined && Number.isFinite(options.maxEntryBytes)
        ? Math.max(1024, Math.floor(options.maxEntryBytes))
        : this.maxBytes;
    this.onEvict = options.onEvict;
    this.onBudgetChange = options.onBudgetChange;
  }

  get(key: string): T | undefined {
    const existing = this.map.get(key);
    if (!existing) {
      this.misses += 1;
      return undefined;
    }
    // Promote to MRU
    this.map.delete(key);
    this.map.set(key, existing);
    this.hits += 1;
    return existing.value;
  }

  has(key: string): boolean {
    return this.map.has(key);
  }

  set(key: string, value: T, bytes: number): boolean {
    if (!Number.isFinite(bytes) || bytes < 0) {
      return false;
    }
    const normalizedBytes = Math.round(bytes);
    if (normalizedBytes > this.maxEntryBytes) {
      this.onEvict?.(value, key);
      return false;
    }

    const existing = this.map.get(key);
    if (existing) {
      this.totalBytes = Math.max(0, this.totalBytes - existing.bytes);
      this.map.delete(key);
      if (existing.value !== value) {
        this.onEvict?.(existing.value, key);
      }
    }

    while (
      this.map.size > 0 &&
      (this.map.size >= this.maxEntries || this.totalBytes + normalizedBytes > this.maxBytes)
    ) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.map.get(oldestKey);
      this.map.delete(oldestKey);
      if (oldest) {
        this.totalBytes = Math.max(0, this.totalBytes - oldest.bytes);
        this.onEvict?.(oldest.value, oldestKey);
      }
      this.evictions += 1;
    }

    this.map.set(key, { value, bytes: normalizedBytes });
    this.totalBytes += normalizedBytes;
    this.onBudgetChange?.();
    return true;
  }

  shrinkToBytes(targetBytes: number): number {
    const cap = Number.isFinite(targetBytes) ? Math.max(0, Math.floor(targetBytes)) : 0;
    let evicted = 0;
    while (this.map.size > 0 && this.totalBytes > cap) {
      const oldestKey = this.map.keys().next().value;
      if (oldestKey === undefined) break;
      const oldest = this.map.get(oldestKey);
      this.map.delete(oldestKey);
      if (oldest) {
        this.totalBytes = Math.max(0, this.totalBytes - oldest.bytes);
        this.onEvict?.(oldest.value, oldestKey);
      }
      this.evictions += 1;
      evicted += 1;
    }
    return evicted;
  }

  delete(key: string): boolean {
    const existing = this.map.get(key);
    if (!existing) return false;
    this.map.delete(key);
    this.totalBytes = Math.max(0, this.totalBytes - existing.bytes);
    this.onEvict?.(existing.value, key);
    return true;
  }

  deleteMatching(predicate: (key: string, value: T) => boolean): number {
    let removed = 0;
    for (const [key, node] of Array.from(this.map.entries())) {
      if (predicate(key, node.value)) {
        this.map.delete(key);
        this.totalBytes = Math.max(0, this.totalBytes - node.bytes);
        this.onEvict?.(node.value, key);
        removed += 1;
      }
    }
    return removed;
  }

  clear(): void {
    if (this.onEvict) {
      for (const [key, node] of this.map.entries()) {
        this.onEvict(node.value, key);
      }
    }
    this.map.clear();
    this.totalBytes = 0;
  }

  getStats(): ByteBudgetCacheStats {
    return {
      entries: this.map.size,
      totalBytes: this.totalBytes,
      maxEntries: this.maxEntries,
      maxBytes: this.maxBytes,
      hits: this.hits,
      misses: this.misses,
      evictions: this.evictions,
    };
  }
}
