import { describe, expect, it } from "vitest";
import { createRedisConnectionOptions, parseRedisUrl } from "./redis";

describe("parseRedisUrl", () => {
  it("parses a plain redis URL with defaults", () => {
    expect(parseRedisUrl("redis://localhost")).toEqual({
      host: "localhost",
      port: 6379,
      tls: false,
    });
  });

  it("parses port, database index and percent-decoded credentials", () => {
    expect(parseRedisUrl("redis://app:p%40ss%3Aword@redis.example.com:6380/2")).toEqual({
      host: "redis.example.com",
      port: 6380,
      username: "app",
      password: "p@ss:word",
      db: 2,
      tls: false,
    });
    expect(parseRedisUrl("rediss://:secret@cache.example.com:6379").tls).toBe(true);
    expect(parseRedisUrl("rediss://:secret@cache.example.com:6379").username).toBeUndefined();
    expect(parseRedisUrl("redis://:secret@127.0.0.1:6379/0")).toMatchObject({ password: "secret", db: 0 });
  });

  it("rejects malformed URLs, schemes, ports and database indexes", () => {
    expect(() => parseRedisUrl("not a url")).toThrow(/not a valid URL/);
    expect(() => parseRedisUrl("http://localhost:6379")).toThrow(/must start with redis/);
    // WHATWG URL rejects out-of-range ports before our own validation runs.
    expect(() => parseRedisUrl("redis://localhost:99999")).toThrow(/not a valid URL|invalid port/);
    expect(() => parseRedisUrl("redis://localhost:6379/abc")).toThrow(/invalid database index/);
  });
});

describe("createRedisConnectionOptions", () => {
  it("uses unlimited retries for workers and bounded retries for producers", () => {
    const worker = createRedisConnectionOptions("rediss://user:pass@redis.example.com:6380/1", "worker");
    expect(worker).toMatchObject({
      host: "redis.example.com",
      port: 6380,
      username: "user",
      password: "pass",
      db: 1,
      maxRetriesPerRequest: null,
      tls: {},
    });
    const producer = createRedisConnectionOptions("redis://127.0.0.1:6379", "producer");
    expect(producer).toMatchObject({ host: "127.0.0.1", port: 6379, maxRetriesPerRequest: 2 });
    expect(producer.tls).toBeUndefined();
    expect(producer.username).toBeUndefined();
    expect(producer.db).toBeUndefined();
  });
});
