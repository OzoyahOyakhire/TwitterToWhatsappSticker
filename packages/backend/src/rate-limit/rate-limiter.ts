import { Redis } from "ioredis";

/**
 * Atomic fixed-window counter: increment the bucket key, set its expiry on the
 * first hit and return `[count, ttlSeconds]` in one Redis round trip.
 */
export const FIXED_WINDOW_SCRIPT = `
local current = redis.call('INCR', KEYS[1])
if current == 1 then
  redis.call('EXPIRE', KEYS[1], ARGV[1])
end
local ttl = redis.call('TTL', KEYS[1])
return { current, ttl }
`.trim();

export interface RateLimitRule {
  /** Maximum requests allowed per identifier inside one window. */
  limit: number;
  windowSeconds: number;
}

export interface RateLimitResult {
  allowed: boolean;
  limit: number;
  remaining: number;
  /** Seconds until the current window resets (also used for `Retry-After`). */
  resetSeconds: number;
}

export interface RateLimiter {
  consume(bucket: string, identifier: string, rule: RateLimitRule): Promise<RateLimitResult>;
}

/** Thrown when the counter backend cannot answer; callers decide how to degrade. */
export class RateLimiterUnavailableError extends Error {
  constructor(message = "The rate limiter is unavailable", options: { cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "RateLimiterUnavailableError";
  }
}

/** Minimal Redis surface used by the limiter (lets tests inject a fake). */
export interface RedisEvalClient {
  eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown>;
}

function safeSegment(value: string): string {
  const cleaned = value.replace(/[^A-Za-z0-9:._-]/g, "_").slice(0, 80);
  return cleaned.length > 0 ? cleaned : "unknown";
}

/** Build the Redis key for one bucket + client identifier. */
export function buildRateLimitKey(bucket: string, identifier: string, keyPrefix = "rl:"): string {
  return `${keyPrefix}${safeSegment(bucket)}:${safeSegment(identifier)}`;
}

function withTimeout<T>(promise: Promise<T>, timeoutMs: number): Promise<T> {
  return new Promise<T>((resolve, reject) => {
    const timer = setTimeout(() => {
      reject(new RateLimiterUnavailableError("The rate limiter timed out"));
    }, timeoutMs);
    timer.unref?.();
    promise.then(
      (value) => {
        clearTimeout(timer);
        resolve(value);
      },
      (error: unknown) => {
        clearTimeout(timer);
        reject(error);
      },
    );
  });
}

export interface RedisRateLimiterOptions {
  redisUrl: string;
  /** Prefix for all limiter keys (default `rl:`). */
  keyPrefix?: string;
  /** How long a single limiter command may take before failing (default 1500 ms). */
  commandTimeoutMs?: number;
  /** Called whenever the backend fails (for structured logging). */
  onError?: (error: RateLimiterUnavailableError) => void;
  /** Test seam: replace the Redis client. */
  client?: RedisEvalClient;
}

/**
 * Redis-backed fixed-window rate limiter shared by the API routes.
 *
 * It deliberately does not queue commands while disconnected
 * (`enableOfflineQueue: false`): when Redis is down a request must fail fast
 * with `RateLimiterUnavailableError` instead of hanging in a retry buffer.
 */
export class RedisRateLimiter implements RateLimiter {
  private readonly client: RedisEvalClient;
  private readonly ownedClient: Redis | null;
  private readonly keyPrefix: string;
  private readonly commandTimeoutMs: number;
  private readonly onError: (error: RateLimiterUnavailableError) => void;

  constructor(options: RedisRateLimiterOptions) {
    this.keyPrefix = options.keyPrefix ?? "rl:";
    this.commandTimeoutMs = Math.max(100, options.commandTimeoutMs ?? 1_500);
    this.onError =
      options.onError ??
      ((error) => {
        console.error("[rate-limit] limiter unavailable:", error.message);
      });
    if (options.client) {
      this.client = options.client;
      this.ownedClient = null;
    } else {
      const redis = new Redis(options.redisUrl, {
        maxRetriesPerRequest: 1,
        enableOfflineQueue: false,
        connectTimeout: 3_000,
        retryStrategy: (times: number) => Math.min(times * 200, 2_000),
      });
      // Connection errors are surfaced (and logged) through `consume` when a
      // request actually needs the limiter; this listener only prevents an
      // unhandled EventEmitter "error" from crashing the process.
      redis.on("error", () => undefined);
      this.client = redis;
      this.ownedClient = redis;
    }
  }

  async consume(bucket: string, identifier: string, rule: RateLimitRule): Promise<RateLimitResult> {
    if (!Number.isInteger(rule.limit) || rule.limit < 1) {
      throw new RangeError("Rate limit must be a positive integer");
    }
    if (!Number.isInteger(rule.windowSeconds) || rule.windowSeconds < 1) {
      throw new RangeError("Rate limit window must be a positive integer");
    }

    const key = buildRateLimitKey(bucket, identifier, this.keyPrefix);
    let raw: unknown;
    try {
      raw = await withTimeout(
        Promise.resolve(this.client.eval(FIXED_WINDOW_SCRIPT, 1, key, rule.windowSeconds)),
        this.commandTimeoutMs,
      );
    } catch (error) {
      const unavailable =
        error instanceof RateLimiterUnavailableError
          ? error
          : new RateLimiterUnavailableError("The rate limiter is unavailable", { cause: error });
      this.onError(unavailable);
      throw unavailable;
    }

    const values = Array.isArray(raw) ? raw : [];
    const count = Number(values[0]);
    const ttl = Number(values[1]);
    if (!Number.isFinite(count)) {
      const unavailable = new RateLimiterUnavailableError("The rate limiter returned an unexpected response");
      this.onError(unavailable);
      throw unavailable;
    }

    const resetSeconds = Number.isFinite(ttl) && ttl > 0 ? Math.ceil(ttl) : rule.windowSeconds;
    return {
      allowed: count <= rule.limit,
      limit: rule.limit,
      remaining: Math.max(0, rule.limit - count),
      resetSeconds,
    };
  }

  /** Close the underlying Redis connection when this limiter owns it. */
  async close(): Promise<void> {
    if (!this.ownedClient) return;
    try {
      await this.ownedClient.quit();
    } catch {
      this.ownedClient.disconnect();
    }
  }
}
