import { sql } from "drizzle-orm";
import type { Database } from "../db/client";
import { buildRateLimitKey, RateLimiterUnavailableError } from "./rate-limiter";
import type { RateLimitResult, RateLimiter, RateLimitRule } from "./rate-limiter";

export interface PostgresRateLimiterOptions {
  /** Prefix for all limiter keys (default `rl:`). */
  keyPrefix?: string;
  /** Clock seam for tests. */
  now?: () => Date;
  /** Called whenever the database cannot answer (for structured logging). */
  onError?: (error: RateLimiterUnavailableError) => void;
  /** Delete expired counters every Nth call (default 200; 0 disables pruning). */
  pruneEvery?: number;
}

interface RateLimitRow {
  [key: string]: unknown;
  count: number | string;
  reset_at: Date | string;
}

/**
 * PostgreSQL-backed fixed-window rate limiter with the same semantics as the
 * Redis limiter, used by the Redis-free mode (`QUEUE_DRIVER=postgres`).
 *
 * Every web instance shares the `rate_limits` table, so limits hold across
 * Vercel serverless instances and cold starts. One atomic upsert per request:
 * a new or expired window restarts at 1, otherwise the count is incremented.
 * If the database cannot answer it throws `RateLimiterUnavailableError` so
 * callers degrade exactly like with the Redis limiter (fail closed for
 * convert/extract, fail open for reads).
 */
export class PostgresRateLimiter implements RateLimiter {
  private readonly db: Database;
  private readonly keyPrefix: string;
  private readonly now: () => Date;
  private readonly onError: (error: RateLimiterUnavailableError) => void;
  private readonly pruneEvery: number;
  private calls = 0;

  constructor(db: Database, options: PostgresRateLimiterOptions = {}) {
    this.db = db;
    this.keyPrefix = options.keyPrefix ?? "rl:";
    this.now = options.now ?? (() => new Date());
    this.onError =
      options.onError ??
      ((error) => {
        console.error("[rate-limit] limiter unavailable:", error.message);
      });
    this.pruneEvery = Math.max(0, Math.floor(options.pruneEvery ?? 200));
  }

  async consume(bucket: string, identifier: string, rule: RateLimitRule): Promise<RateLimitResult> {
    if (!Number.isInteger(rule.limit) || rule.limit < 1) {
      throw new RangeError("Rate limit must be a positive integer");
    }
    if (!Number.isInteger(rule.windowSeconds) || rule.windowSeconds < 1) {
      throw new RangeError("Rate limit window must be a positive integer");
    }

    const now = this.now();
    const nowMs = now.getTime();
    const resetAt = new Date(nowMs + rule.windowSeconds * 1_000);
    const key = buildRateLimitKey(bucket, identifier, this.keyPrefix);

    let row: RateLimitRow | undefined;
    try {
      const result = await this.db.execute<RateLimitRow>(sql`
        insert into "rate_limits" ("key", "count", "reset_at")
        values (${key}, 1, ${resetAt})
        on conflict ("key") do update set
          "count" = case when "rate_limits"."reset_at" <= ${now} then 1 else "rate_limits"."count" + 1 end,
          "reset_at" = case when "rate_limits"."reset_at" <= ${now} then ${resetAt} else "rate_limits"."reset_at" end
        returning "count", "reset_at"
      `);
      row = result.rows[0];
    } catch (error) {
      const unavailable = new RateLimiterUnavailableError("The rate limiter is unavailable", { cause: error });
      this.onError(unavailable);
      throw unavailable;
    }

    const count = Number(row?.count);
    if (!row || !Number.isFinite(count)) {
      const unavailable = new RateLimiterUnavailableError("The rate limiter returned an unexpected response");
      this.onError(unavailable);
      throw unavailable;
    }

    const resetMs = new Date(row.reset_at).getTime();
    const resetSeconds = Number.isFinite(resetMs)
      ? Math.max(1, Math.ceil((resetMs - nowMs) / 1_000))
      : rule.windowSeconds;

    if (this.pruneEvery > 0) {
      this.calls += 1;
      if (this.calls % this.pruneEvery === 0) {
        // Fire and forget: pruning must never slow down or fail a request.
        void this.prune(now).catch(() => undefined);
      }
    }

    return {
      allowed: count <= rule.limit,
      limit: rule.limit,
      remaining: Math.max(0, rule.limit - count),
      resetSeconds,
    };
  }

  /** Delete counters whose window has already ended. */
  async prune(now: Date = this.now()): Promise<void> {
    await this.db.execute(sql`delete from "rate_limits" where "reset_at" <= ${now}`);
  }
}
