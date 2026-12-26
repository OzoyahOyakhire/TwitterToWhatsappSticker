import { sql } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDatabase, type Database, type DatabaseHandle } from "../db/client";
import { runMigrations } from "../db/migrate";
import { PostgresRateLimiter } from "./postgres-rate-limiter";
import { RateLimiterUnavailableError } from "./rate-limiter";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

describe("PostgresRateLimiter validation and failures", () => {
  it("rejects invalid rules before touching the database", async () => {
    const limiter = new PostgresRateLimiter({} as Database);
    await expect(limiter.consume("convert", "a", { limit: 0, windowSeconds: 60 })).rejects.toThrow(RangeError);
    await expect(limiter.consume("convert", "a", { limit: 1, windowSeconds: 0 })).rejects.toThrow(RangeError);
    await expect(limiter.consume("convert", "a", { limit: 1.5, windowSeconds: 60 })).rejects.toThrow(RangeError);
  });

  it("throws RateLimiterUnavailableError and calls onError when the database fails", async () => {
    const errors: RateLimiterUnavailableError[] = [];
    const brokenDb = {
      execute: async () => {
        throw new Error("connection refused");
      },
    } as unknown as Database;
    const limiter = new PostgresRateLimiter(brokenDb, {
      onError: (error) => errors.push(error),
      pruneEvery: 0,
    });

    await expect(limiter.consume("convert", "a", { limit: 1, windowSeconds: 60 })).rejects.toMatchObject({
      name: "RateLimiterUnavailableError",
    });
    expect(errors).toHaveLength(1);
  });

  it("treats an empty result as an unavailable limiter", async () => {
    const emptyDb = { execute: async () => ({ rows: [] }) } as unknown as Database;
    const limiter = new PostgresRateLimiter(emptyDb, { onError: () => undefined, pruneEvery: 0 });
    await expect(limiter.consume("convert", "a", { limit: 1, windowSeconds: 60 })).rejects.toMatchObject({
      name: "RateLimiterUnavailableError",
    });
  });
});

/**
 * Integration tests against a real PostgreSQL instance. Skipped unless
 * TEST_DATABASE_URL points at a disposable database.
 */
describe.skipIf(!TEST_DATABASE_URL)("PostgresRateLimiter (database)", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = createDatabase(TEST_DATABASE_URL as string, { max: 4 });
    await runMigrations(handle.db);
  });

  afterAll(async () => {
    await handle?.close();
  });

  beforeEach(async () => {
    await handle.db.execute(sql`delete from "rate_limits"`);
  });

  async function storedCount(): Promise<number> {
    type CountRow = { n: number | string };
    const result = await handle.db.execute<CountRow>(sql`select count(*)::int as n from "rate_limits"`);
    return Number(result.rows[0]?.n);
  }

  it("allows up to the limit inside one window and blocks after it", async () => {
    let now = new Date("2026-03-01T10:00:00.000Z");
    const limiter = new PostgresRateLimiter(handle.db, { now: () => now });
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
    now = new Date(now.getTime() + 10_000);
    expect(await limiter.consume("extract", "1.2.3.4", rule)).toEqual({
      allowed: false,
      limit: 2,
      remaining: 0,
      resetSeconds: 50,
    });
    expect(await storedCount()).toBe(1);
  });

  it("starts a fresh window when the previous one expires", async () => {
    let now = new Date("2026-03-01T10:00:00.000Z");
    const limiter = new PostgresRateLimiter(handle.db, { now: () => now });
    const rule = { limit: 1, windowSeconds: 30 };

    expect((await limiter.consume("convert", "local", rule)).allowed).toBe(true);
    expect((await limiter.consume("convert", "local", rule)).allowed).toBe(false);

    now = new Date(now.getTime() + 29_999);
    expect((await limiter.consume("convert", "local", rule)).allowed).toBe(false);

    now = new Date(now.getTime() + 1);
    expect(await limiter.consume("convert", "local", rule)).toEqual({
      allowed: true,
      limit: 1,
      remaining: 0,
      resetSeconds: 30,
    });
    expect(await storedCount()).toBe(1);
  });

  it("isolates buckets and identifiers from each other", async () => {
    const now = new Date("2026-03-01T10:00:00.000Z");
    const limiter = new PostgresRateLimiter(handle.db, { now: () => now });
    const rule = { limit: 1, windowSeconds: 60 };

    expect((await limiter.consume("convert", "a", rule)).allowed).toBe(true);
    expect((await limiter.consume("convert", "a", rule)).allowed).toBe(false);
    expect((await limiter.consume("convert", "b", rule)).allowed).toBe(true);
    expect((await limiter.consume("extract", "a", rule)).allowed).toBe(true);
    expect(await storedCount()).toBe(3);
  });

  it("prunes expired counters and can start over afterwards", async () => {
    const start = new Date("2026-03-01T10:00:00.000Z");
    const limiter = new PostgresRateLimiter(handle.db, { now: () => start });
    await limiter.consume("read", "a", { limit: 5, windowSeconds: 60 });
    await limiter.consume("read", "a", { limit: 5, windowSeconds: 60 });
    expect(await storedCount()).toBe(1);

    await limiter.prune(new Date(start.getTime() + 61_000));
    expect(await storedCount()).toBe(0);

    const fresh = await limiter.consume("read", "a", { limit: 5, windowSeconds: 60 });
    expect(fresh.allowed).toBe(true);
    expect(fresh.remaining).toBe(4);
  });
});
