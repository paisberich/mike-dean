/**
 * Per-user fixed-window rate limiter (in memory).
 *
 * Keyed by Discord user id after authorization succeeds, so unauthenticated
 * traffic cannot consume an allowed user's quota. Process local by design;
 * see docs/security.md for the multi-instance limitation.
 */
export class RateLimiter {
  /**
   * @param {object} options
   * @param {number} [options.limit]
   * @param {number} [options.windowMs]
   * @param {() => number} [options.clock]
   * @param {number} [options.maxKeys]
   */
  constructor({ limit = 10, windowMs = 60_000, clock = () => Date.now(), maxKeys = 10_000 } = {}) {
    if (!Number.isInteger(limit) || limit < 1) throw new Error('RateLimiter requires limit >= 1');
    if (!Number.isFinite(windowMs) || windowMs <= 0) throw new Error('RateLimiter requires windowMs > 0');
    this.limit = limit;
    this.windowMs = windowMs;
    this.clock = clock;
    this.maxKeys = Math.max(1, maxKeys);
    /** @type {Map<string, { count: number, resetAt: number }>} */
    this.buckets = new Map();
  }

  /**
   * @param {string} key
   * @returns {{ allowed: boolean, retryAfterMs?: number, remaining?: number }}
   */
  consume(key) {
    const now = this.clock();
    let bucket = this.buckets.get(key);
    if (!bucket || bucket.resetAt <= now) {
      bucket = { count: 0, resetAt: now + this.windowMs };
      this.buckets.set(key, bucket);
    }
    if (bucket.count >= this.limit) {
      return { allowed: false, retryAfterMs: Math.max(0, bucket.resetAt - now) };
    }
    bucket.count += 1;
    if (this.buckets.size > this.maxKeys) this.prune(now);
    return { allowed: true, remaining: this.limit - bucket.count };
  }

  /** @param {number} [now] */
  prune(now = this.clock()) {
    for (const [key, bucket] of this.buckets) {
      if (bucket.resetAt <= now) this.buckets.delete(key);
    }
  }
}
