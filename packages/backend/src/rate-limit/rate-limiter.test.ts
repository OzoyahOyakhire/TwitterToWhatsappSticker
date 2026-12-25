import { describe, expect, it } from "vitest";
import {
  FIXED_WINDOW_SCRIPT,
  RateLimiterUnavailableError,
  RedisRateLimiter,
  buildRateLimitKey,
  type RedisEvalClient,
} from "./rate-limiter";

class FakeEvalClient implements RedisEvalClient {
  readonly calls: Array<{ script: string; numKeys: number; args: Array<string | number> }> = [];

  constructor(private readonly behavior: (key: string, windowSeconds: number) => unknown | Promise<unknown>) {}

  async eval(script: string, numKeys: number, ...args: Array<string | number>): Promise<unknown> {
    this.calls.push({ script, numKeys, args });
    return this.behavior(String(args[0]), Number(args[1]));
  }
}

const RULE = { limit: 5, windowSeconds: 60 };

function createLimiter(behavior: (key: string, windowSeconds: number) => unknown, options: { timeoutMs?: number; onError?: (e: Error) => void } = {}) {
  const client = new FakeEvalClient(behavior);
  const errors: Error[] = [];
  const limiter = new RedisRateLimiter({
    redisUrl: "redis://127.0.0.1:6379",
    client,
    commandTimeoutMs: options.timeoutMs ?? 500,
    onError: options.onError ?? ((error) => errors.push(error)),
  });
  return { limiter, client, errors };
}

describe("buildRateLimitKey", () => {
  it("namespaces keys by bucket and identifier", () => {
    expect(buildRateLimitKey("convert", "203.0.113.9")).toBe("rl:convert:203.0.113.9");
    expect(buildRateLimitKey("read", "2001:db8::1", "app:")).toBe("app:read:2001:db8::1");
  });

  it("sanitizes hostile characters and truncates long identifiers", () => {
    expect(buildRateLimitKey("a b", "ip;drop:table")).toBe("rl:a_b:ip_drop:table");
    expect(buildRateLimitKey("convert", "x".repeat(200))).toBe(`rl:convert:${"x".repeat(80)}`);
    expect(buildRateLimitKey("convert", "!!!")).toBe("rl:convert:___");
    expect(buildRateLimitKey("", "")).toBe("rl:unknown:unknown");
  });
});

describe("RedisRateLimiter.consume", () => {
  it("returns allowed with remaining quota and reset time inside the window", async () => {
    const { limiter, client } = createLimiter(() => [3, 42]);

    const result = await limiter.consume("convert", "203.0.113.9", RULE);

    expect(result).toEqual({ allowed: true, limit: 5, remaining: 2, resetSeconds: 42 });
    expect(client.calls).toHaveLength(1);
    expect(client.calls[0]).toMatchObject({
      script: FIXED_WINDOW_SCRIPT,
      numKeys: 1,
      args: ["rl:convert:203.0.113.9", 60],
    });
    expect(FIXED_WINDOW_SCRIPT).toContain("INCR");
    expect(FIXED_WINDOW_SCRIPT).toContain("EXPIRE");
  });

  it("allows exactly the limit-th request and denies the next one", async () => {
    const atLimit = await createLimiter(() => [5, 10]).limiter.consume("read", "client", RULE);
    expect(atLimit).toEqual({ allowed: true, limit: 5, remaining: 0, resetSeconds: 10 });

    const overLimit = await createLimiter(() => [6, 17]).limiter.consume("read", "client", RULE);
    expect(overLimit).toEqual({ allowed: false, limit: 5, remaining: 0, resetSeconds: 17 });
  });

  it("falls back to the window length when Redis reports no TTL", async () => {
    const { limiter } = createLimiter(() => [1, -1]);
    const result = await limiter.consume("extract", "client", RULE);
    expect(result.resetSeconds).toBe(60);
  });

  it("stringifies numeric replies (Redis clients may return strings)", async () => {
    const { limiter } = createLimiter(() => ["2", "15"]);
    expect(await limiter.consume("extract", "client", RULE)).toEqual({
      allowed: true,
      limit: 5,
      remaining: 3,
      resetSeconds: 15,
    });
  });

  it("throws RateLimiterUnavailableError when Redis rejects", async () => {
    const { limiter, errors } = createLimiter(() => {
      throw new Error("ECONNREFUSED");
    });

    await expect(limiter.consume("convert", "client", RULE)).rejects.toBeInstanceOf(RateLimiterUnavailableError);
    expect(errors).toHaveLength(1);
    expect(errors[0]?.message).toContain("unavailable");
  });

  it("throws RateLimiterUnavailableError when Redis does not answer in time", async () => {
    const { limiter, errors } = createLimiter(() => new Promise(() => undefined), { timeoutMs: 100 });

    await expect(limiter.consume("convert", "client", RULE)).rejects.toThrow(/timed out/);
    expect(errors[0]).toBeInstanceOf(RateLimiterUnavailableError);
  });

  it("throws RateLimiterUnavailableError on an unexpected reply shape", async () => {
    const { limiter } = createLimiter(() => ({ nope: true }));
    await expect(limiter.consume("convert", "client", RULE)).rejects.toBeInstanceOf(RateLimiterUnavailableError);

    const nan = createLimiter(() => ["not-a-number", 10]);
    await expect(nan.limiter.consume("convert", "client", RULE)).rejects.toBeInstanceOf(RateLimiterUnavailableError);
  });

  it("rejects invalid rules without calling Redis", async () => {
    const { limiter, client } = createLimiter(() => [1, 1]);
    await expect(limiter.consume("convert", "client", { limit: 0, windowSeconds: 60 })).rejects.toBeInstanceOf(RangeError);
    await expect(limiter.consume("convert", "client", { limit: 5, windowSeconds: 0 })).rejects.toBeInstanceOf(RangeError);
    await expect(limiter.consume("convert", "client", { limit: 5.5, windowSeconds: 60 })).rejects.toBeInstanceOf(RangeError);
    expect(client.calls).toHaveLength(0);
  });

  it("close() is a no-op for an injected client", async () => {
    const { limiter } = createLimiter(() => [1, 1]);
    await expect(limiter.close()).resolves.toBeUndefined();
  });

  it("constructs a real Redis client without connecting eagerly to a missing server for close()", async () => {
    // Construction must not throw even when no Redis is reachable; failures
    // surface per request through consume(). Closed immediately afterwards.
    const limiter = new RedisRateLimiter({
      redisUrl: "redis://127.0.0.1:6399",
      onError: () => undefined,
    });
    await limiter.close();
  });
});
