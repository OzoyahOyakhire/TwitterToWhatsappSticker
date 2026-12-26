import { describe, expect, it } from "vitest";
import { MemoryRateLimiter } from "./memory-rate-limiter";

describe("MemoryRateLimiter", () => {
  it("allows up to the limit inside one window and blocks after it", async () => {
    let now = 1_000_000;
    const limiter = new MemoryRateLimiter({ now: () => now });
    const rule = { limit: 2, windowSeconds: 60 };

    expect(await limiter.consume("extract", "1.2.3.4", rule)).toEqual({
      allowed: true,
      limit: 2,
      remaining: 1,
      resetSeconds: 60,
    });
    expect(await limiter.consume("extract", "1.2.3.4", rule)).toEqual({
      allowed: true,
      limit: 2,
      remaining: 0,
      resetSeconds: 60,
    });
    now += 10_000;
    expect(await limiter.consume("extract", "1.2.3.4", rule)).toEqual({
      allowed: false,
      limit: 2,
      remaining: 0,
      resetSeconds: 50,
    });
  });

  it("starts a fresh window when the previous one expires", async () => {
    let now = 1_000_000;
    const limiter = new MemoryRateLimiter({ now: () => now });
    const rule = { limit: 1, windowSeconds: 30 };

    expect((await limiter.consume("convert", "local", rule)).allowed).toBe(true);
    expect((await limiter.consume("convert", "local", rule)).allowed).toBe(false);
    now += 29_999;
    expect((await limiter.consume("convert", "local", rule)).allowed).toBe(false);
    now += 1;
    expect(await limiter.consume("convert", "local", rule)).toEqual({
      allowed: true,
      limit: 1,
      remaining: 0,
      resetSeconds: 30,
    });
  });

  it("isolates buckets and identifiers from each other", async () => {
    const limiter = new MemoryRateLimiter({ now: () => 500 });
    const rule = { limit: 1, windowSeconds: 60 };

    expect((await limiter.consume("convert", "a", rule)).allowed).toBe(true);
    expect((await limiter.consume("convert", "a", rule)).allowed).toBe(false);
    expect((await limiter.consume("convert", "b", rule)).allowed).toBe(true);
    expect((await limiter.consume("extract", "a", rule)).allowed).toBe(true);
    expect((await limiter.consume("read", "a", { limit: 5, windowSeconds: 60 })).remaining).toBe(4);
  });

  it("rejects invalid rules like the Redis limiter does", async () => {
    const limiter = new MemoryRateLimiter();
    await expect(limiter.consume("convert", "a", { limit: 0, windowSeconds: 60 })).rejects.toThrow(RangeError);
    await expect(limiter.consume("convert", "a", { limit: 1, windowSeconds: 0 })).rejects.toThrow(RangeError);
    await expect(limiter.consume("convert", "a", { limit: 1.5, windowSeconds: 60 })).rejects.toThrow(RangeError);
  });

  it("sweeps expired windows when the map grows past maxEntries and can be reset", async () => {
    let now = 0;
    const limiter = new MemoryRateLimiter({ now: () => now, maxEntries: 2 });
    const rule = { limit: 1, windowSeconds: 10 };

    await limiter.consume("convert", "a", rule); // window ends at 10_000
    now = 10_000;
    // Trigger a sweep by adding entries after "a" has expired.
    await limiter.consume("convert", "b", rule);
    await limiter.consume("convert", "c", rule);
    // "a" was swept, so it gets a fresh window instead of being blocked.
    expect((await limiter.consume("convert", "a", rule)).allowed).toBe(true);
    limiter.reset();
    expect((await limiter.consume("convert", "b", rule)).allowed).toBe(true);
  });
});
