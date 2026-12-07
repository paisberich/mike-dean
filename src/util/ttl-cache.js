/**
 * Small in-memory TTL cache.
 *
 * This is process local: with more than one instance a replayed interaction is
 * only detected by the instance that saw it first (see docs/security.md). The
 * cache is bounded so untrusted interaction ids cannot exhaust memory.
 */
export class TtlCache {
  /**
   * @param {object} options
   * @param {number} options.ttlMs
   * @param {number} [options.maxEntries]
   * @param {() => number} [options.clock]
   */
  constructor({ ttlMs, maxEntries = 1000, clock = () => Date.now() } = {}) {
    if (!Number.isFinite(ttlMs) || ttlMs <= 0) throw new Error('TtlCache requires a positive ttlMs');
    this.ttlMs = ttlMs;
    this.maxEntries = Math.max(1, maxEntries);
    this.clock = clock;
    /** @type {Map<string, { value: unknown, expiresAt: number }>} */
    this.entries = new Map();
  }

  get size() {
    return this.entries.size;
  }

  /** @param {string} key */
  get(key) {
    const entry = this.entries.get(key);
    if (!entry) return undefined;
    if (entry.expiresAt <= this.clock()) {
      this.entries.delete(key);
      return undefined;
    }
    return entry.value;
  }

  /**
   * @param {string} key
   * @param {unknown} value
   */
  set(key, value) {
    if (this.entries.size >= this.maxEntries && !this.entries.has(key)) {
      this.prune();
      if (this.entries.size >= this.maxEntries) {
        const oldest = this.entries.keys().next();
        if (!oldest.done) this.entries.delete(oldest.value);
      }
    }
    this.entries.set(key, { value, expiresAt: this.clock() + this.ttlMs });
  }

  prune() {
    const now = this.clock();
    for (const [key, entry] of this.entries) {
      if (entry.expiresAt <= now) this.entries.delete(key);
    }
  }

  clear() {
    this.entries.clear();
  }
}
