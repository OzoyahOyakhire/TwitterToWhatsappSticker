import { buildRateLimitKey } from "./rate-limiter";
import type { RateLimitResult, RateLimiter, RateLimitRule } from "./rate-limiter";

export interface MemoryRateLimiterOptions {
  /** Prefix for all limiter keys (default `rl:`). */
  keyPrefix?: string;
  /** Clock seam for tests. */
  now?: () => number;
  /** Above this many tracked buckets, expired entries are swept (default 10 000). */
  maxEntries?: number;
}

interface CounterWindow {
  count: number;
  /** Epoch milliseconds when the current fixed window ends. */
  resetAt: number;
}

/**
 * In-process fixed-window rate limiter with the same semantics as the Redis
 * limiter, used by the Postgres-only local mode (`QUEUE_DRIVER=postgres`) where
 * no Redis is available.
 *
 * State lives in the memory of one web process: counters reset on restart and
 * are not shared between instances, so this is NOT meant for multi-instance
 * deployments. It never throws `RateLimiterUnavailableError`.
 */
export class MemoryRateLimiter implements RateLimiter {
  private readonly keyPrefix: string;
  private readonly now: () => number;
  private readonly maxEntries: number;
  private readonly windows = new Map<string, CounterWindow>();

  constructor(options: MemoryRateLimiterOptions = {}) {
    this.keyPrefix = options.keyPrefix ?? "rl:";
    this.now = options.now ?? (() => Date.now());
    this.maxEntries = Math.max(1, options.maxEntries ?? 10_000);
  }

  async consume(bucket: string, identifier: string, rule: RateLimitRule): Promise<RateLimitResult> {
    if (!Number.isInteger(rule.limit) || rule.limit < 1) {
      throw new RangeError("Rate limit must be a positive integer");
    }
    if (!Number.isInteger(rule.windowSeconds) || rule.windowSeconds < 1) {
      throw new RangeError("Rate limit window must be a positive integer");
    }

    const nowMs = this.now();
    const key = buildRateLimitKey(bucket, identifier, this.keyPrefix);
    let window = this.windows.get(key);
    if (window === undefined || window.resetAt <= nowMs) {
      window = { count: 0, resetAt: nowMs + rule.windowSeconds * 1_000 };
      this.windows.set(key, window);
    }
    window.count += 1;

    if (this.windows.size > this.maxEntries) this.sweep(nowMs);

    const resetSeconds = Math.max(1, Math.ceil((window.resetAt - nowMs) / 1_000));
    return {
      allowed: window.count <= rule.limit,
      limit: rule.limit,
      remaining: Math.max(0, rule.limit - window.count),
      resetSeconds,
    };
  }

  /** Drop all counters (tests). */
  reset(): void {
    this.windows.clear();
  }

  private sweep(nowMs: number): void {
    for (const [key, window] of this.windows) {
      if (window.resetAt <= nowMs) this.windows.delete(key);
    }
  }
}
