import type { RedisOptions } from "bullmq";

export interface ParsedRedisUrl {
  host: string;
  port: number;
  username?: string;
  password?: string;
  db?: number;
  tls: boolean;
}

/**
 * Parse `redis://` / `rediss://` connection strings into BullMQ connection
 * options. URL passwords are percent-decoded (managed Redis providers often
 * generate passwords containing reserved characters).
 */
export function parseRedisUrl(rawUrl: string): ParsedRedisUrl {
  let url: URL;
  try {
    url = new URL(rawUrl);
  } catch {
    throw new Error("REDIS_URL is not a valid URL");
  }
  if (url.protocol !== "redis:" && url.protocol !== "rediss:") {
    throw new Error("REDIS_URL must start with redis:// or rediss://");
  }
  const host = url.hostname || "127.0.0.1";
  const port = url.port === "" ? 6379 : Number(url.port);
  if (!Number.isInteger(port) || port <= 0 || port > 65535) {
    throw new Error("REDIS_URL has an invalid port");
  }
  const username = url.username ? decodeURIComponent(url.username) : undefined;
  const password = url.password ? decodeURIComponent(url.password) : undefined;

  const dbPart = url.pathname.replace(/^\/+/, "").replace(/\/+$/, "");
  let db: number | undefined;
  if (dbPart !== "") {
    if (!/^\d+$/.test(dbPart)) throw new Error("REDIS_URL has an invalid database index");
    db = Number(dbPart);
  }

  return {
    host,
    port,
    ...(username !== undefined ? { username } : {}),
    ...(password !== undefined ? { password } : {}),
    ...(db !== undefined ? { db } : {}),
    tls: url.protocol === "rediss:",
  };
}

/**
 * BullMQ connection options. Workers must use `maxRetriesPerRequest: null`
 * (blocking commands wait indefinitely); producers use a small retry count so
 * an API request fails fast instead of hanging when Redis is down.
 */
export function createRedisConnectionOptions(rawUrl: string, mode: "producer" | "worker"): RedisOptions {
  const parsed = parseRedisUrl(rawUrl);
  return {
    host: parsed.host,
    port: parsed.port,
    ...(parsed.username !== undefined ? { username: parsed.username } : {}),
    ...(parsed.password !== undefined ? { password: parsed.password } : {}),
    ...(parsed.db !== undefined ? { db: parsed.db } : {}),
    ...(parsed.tls ? { tls: {} } : {}),
    maxRetriesPerRequest: mode === "worker" ? null : 2,
  };
}
