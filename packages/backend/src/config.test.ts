import path from "node:path";
import { describe, expect, it } from "vitest";
import {
  ConfigError,
  loadServerConfig,
  parseDatabaseConfig,
  parseExtractionEnabled,
  parseServerConfig,
  resetServerConfigCache,
  type ServerEnv,
} from "./config";
import { REPO_ROOT } from "./env";

const BASE_ENV: ServerEnv = {
  DATABASE_URL: "postgres://user:pass@127.0.0.1:5432/whatsapp_sticker",
  REDIS_URL: "redis://127.0.0.1:6379",
};

function captureConfigError(env: ServerEnv): ConfigError {
  try {
    parseServerConfig(env);
  } catch (error) {
    expect(error).toBeInstanceOf(ConfigError);
    return error as ConfigError;
  }
  throw new Error("Expected parseServerConfig to throw");
}

describe("parseDatabaseConfig", () => {
  it("parses a postgres URL and optional TLS flag", () => {
    expect(parseDatabaseConfig({ DATABASE_URL: "postgresql://u:p@db.example.com:5432/app" })).toEqual({
      url: "postgresql://u:p@db.example.com:5432/app",
      ssl: false,
    });
    expect(parseDatabaseConfig({ DATABASE_URL: "postgres://u:p@h/db", DATABASE_SSL: "true" }).ssl).toBe(true);
    expect(parseDatabaseConfig({ DATABASE_URL: "postgres://u:p@h/db", DATABASE_SSL: "1" }).ssl).toBe(true);
    expect(parseDatabaseConfig({ DATABASE_URL: "postgres://u:p@h/db", DATABASE_SSL: "false" }).ssl).toBe(false);
  });

  it("rejects missing or non-postgres URLs", () => {
    expect(() => parseDatabaseConfig({})).toThrow(/DATABASE_URL is required/);
    expect(() => parseDatabaseConfig({ DATABASE_URL: "mysql://h/db" })).toThrow(/must start with postgres/);
  });
});

describe("parseServerConfig", () => {
  it("uses safe local defaults for development", () => {
    const config = parseServerConfig(BASE_ENV);

    expect(config.env).toBe("development");
    expect(config.database).toEqual({ url: BASE_ENV.DATABASE_URL, ssl: false });
    expect(config.redis.url).toBe("redis://127.0.0.1:6379");
    expect(config.storage.driver).toBe("local");
    if (config.storage.driver === "local") {
      expect(config.storage.publicPath).toBe("/api/local-storage");
      expect(config.storage.signingSecret.length).toBeGreaterThan(0);
      expect(config.storage.localDir.endsWith(".data\\storage") || config.storage.localDir.endsWith(".data/storage")).toBe(true);
    }
    expect(config.security.deleteTokenSecret.length).toBeGreaterThan(0);
    expect(config.security.signedUrlTtlSeconds).toBe(300);
    expect(config.retention).toEqual({
      temporaryAssetHours: 24,
      abandonedJobHours: 24,
      cleanupIntervalMinutes: 15,
      cleanupBatchSize: 100,
    });
    expect(config.worker.concurrency).toBe(1);
    expect(config.extraction.enabled).toBe(false);
  });

  it("anchors the default local storage directory to the workspace root so web and worker share a bucket", () => {
    // Without INIT_CWD (for example `pnpm exec next start` from apps/web) the
    // workspace root is found by walking up from the current working directory
    // to pnpm-workspace.yaml.
    const fromCwd = parseServerConfig({ ...BASE_ENV, INIT_CWD: "" });
    expect(fromCwd.storage.driver).toBe("local");
    if (fromCwd.storage.driver === "local") {
      expect(fromCwd.storage.localDir).toBe(path.join(REPO_ROOT, ".data", "storage"));
    }
    // When pnpm sets INIT_CWD (the directory pnpm was invoked from), that
    // workspace root is used instead.
    const fakeRoot = path.resolve(path.sep, "repo-root");
    const fromInitCwd = parseServerConfig({ ...BASE_ENV, INIT_CWD: fakeRoot });
    if (fromInitCwd.storage.driver === "local") {
      expect(fromInitCwd.storage.localDir).toBe(path.join(fakeRoot, ".data", "storage"));
    }
  });

  it("resolves an explicit relative STORAGE_LOCAL_DIR against INIT_CWD or cwd", () => {
    const fakeRoot = path.resolve(path.sep, "repo-root");
    const config = parseServerConfig({
      ...BASE_ENV,
      INIT_CWD: fakeRoot,
      STORAGE_LOCAL_DIR: "var/bucket",
    });
    if (config.storage.driver === "local") {
      expect(config.storage.localDir).toBe(path.resolve(fakeRoot, "var/bucket"));
    }
    const absolute = path.resolve(path.sep, "srv", "bucket");
    const withAbsolute = parseServerConfig({ ...BASE_ENV, STORAGE_LOCAL_DIR: absolute });
    if (withAbsolute.storage.driver === "local") {
      expect(withAbsolute.storage.localDir).toBe(absolute);
    }
  });

  it("builds an R2 storage config with the Cloudflare endpoint derived from the account id", () => {
    const config = parseServerConfig({
      ...BASE_ENV,
      NODE_ENV: "production",
      STORAGE_DRIVER: "r2",
      STORAGE_SIGNING_SECRET: "s".repeat(40),
      STICKER_DELETE_SECRET: "d".repeat(40),
      R2_ACCOUNT_ID: "abc123",
      R2_BUCKET: "stickers",
      R2_ACCESS_KEY_ID: "key-id",
      R2_SECRET_ACCESS_KEY: "secret-key",
    });

    expect(config.storage).toEqual({
      driver: "r2",
      accountId: "abc123",
      bucket: "stickers",
      accessKeyId: "key-id",
      secretAccessKey: "secret-key",
      endpoint: "https://abc123.r2.cloudflarestorage.com",
      forcePathStyle: false,
    });
    expect(config.env).toBe("production");
  });

  it("accepts an explicit R2 endpoint and path-style option without an account id", () => {
    const config = parseServerConfig({
      ...BASE_ENV,
      STORAGE_DRIVER: "r2",
      R2_BUCKET: "stickers",
      R2_ACCESS_KEY_ID: "key-id",
      R2_SECRET_ACCESS_KEY: "secret-key",
      R2_ENDPOINT: "http://127.0.0.1:9000",
      R2_FORCE_PATH_STYLE: "true",
    });
    expect(config.storage.driver).toBe("r2");
    if (config.storage.driver === "r2") {
      expect(config.storage.endpoint).toBe("http://127.0.0.1:9000");
      expect(config.storage.forcePathStyle).toBe(true);
      expect(config.storage.accountId).toBe("");
    }
  });

  it("requires strong signing and delete-token secrets in production", () => {
    const missing = captureConfigError({ ...BASE_ENV, NODE_ENV: "production" });
    expect(missing.issues.join("\n")).toMatch(/STORAGE_SIGNING_SECRET is required in production/);
    expect(missing.issues.join("\n")).toMatch(/STICKER_DELETE_SECRET is required in production/);

    const weak = captureConfigError({
      ...BASE_ENV,
      NODE_ENV: "production",
      STORAGE_SIGNING_SECRET: "too-short",
      STICKER_DELETE_SECRET: "also-short",
    });
    expect(weak.issues.join("\n")).toMatch(/STORAGE_SIGNING_SECRET must be at least 32 characters/);
    expect(weak.issues.join("\n")).toMatch(/STICKER_DELETE_SECRET must be at least 32 characters/);
  });

  it("reports every missing variable at once", () => {
    const error = captureConfigError({});
    const text = error.issues.join("\n");
    expect(text).toMatch(/DATABASE_URL is required/);
    expect(text).toMatch(/REDIS_URL is required/);
  });

  it("rejects a non-redis REDIS_URL and an unknown storage driver", () => {
    const error = captureConfigError({
      ...BASE_ENV,
      REDIS_URL: "http://localhost:6379",
      STORAGE_DRIVER: "gcs",
    });
    expect(error.issues.join("\n")).toMatch(/REDIS_URL must start with redis/);
    expect(error.issues.join("\n")).toMatch(/STORAGE_DRIVER must be either "local" or "r2"/);
  });

  it("reports each missing R2 setting", () => {
    const error = captureConfigError({ ...BASE_ENV, STORAGE_DRIVER: "r2" });
    const text = error.issues.join("\n");
    expect(text).toMatch(/R2_BUCKET is required/);
    expect(text).toMatch(/R2_ACCESS_KEY_ID is required/);
    expect(text).toMatch(/R2_SECRET_ACCESS_KEY is required/);
    expect(text).toMatch(/R2_ACCOUNT_ID \(or R2_ENDPOINT\) is required/);
  });

  it("honours retention, security, worker and extraction overrides", () => {
    const config = parseServerConfig({
      ...BASE_ENV,
      NODE_ENV: "test",
      TEMPORARY_ASSET_HOURS: "48",
      ABANDONED_JOB_HOURS: "6",
      CLEANUP_INTERVAL_MINUTES: "5",
      CLEANUP_BATCH_SIZE: "50",
      SIGNED_URL_TTL_SECONDS: "60",
      WORKER_CONCURRENCY: "2",
      EXTRACTION_ENABLED: "true",
      DATABASE_SSL: "require",
      INIT_CWD: "/srv/app",
      STORAGE_LOCAL_DIR: "var/storage",
      STORAGE_SIGNING_SECRET: "x".repeat(32),
      STICKER_DELETE_SECRET: "y".repeat(32),
      STORAGE_PUBLIC_PATH: "/files/",
    });

    expect(config.retention).toEqual({
      temporaryAssetHours: 48,
      abandonedJobHours: 6,
      cleanupIntervalMinutes: 5,
      cleanupBatchSize: 50,
    });
    expect(config.security.signedUrlTtlSeconds).toBe(60);
    expect(config.worker.concurrency).toBe(2);
    expect(config.extraction.enabled).toBe(true);
    expect(config.env).toBe("test");
    if (config.storage.driver === "local") {
      expect(config.storage.localDir).toBe(path.resolve("/srv/app", "var/storage"));
      expect(config.storage.publicPath).toBe("/files/");
      expect(config.storage.signingSecret).toBe("x".repeat(32));
    }
  });

  it("rejects out-of-range numeric settings", () => {
    const error = captureConfigError({
      ...BASE_ENV,
      TEMPORARY_ASSET_HOURS: "0",
      SIGNED_URL_TTL_SECONDS: "1",
      WORKER_CONCURRENCY: "99",
      CLEANUP_BATCH_SIZE: "1.5",
    });
    const text = error.issues.join("\n");
    expect(text).toMatch(/TEMPORARY_ASSET_HOURS/);
    expect(text).toMatch(/SIGNED_URL_TTL_SECONDS/);
    expect(text).toMatch(/WORKER_CONCURRENCY/);
    expect(text).toMatch(/CLEANUP_BATCH_SIZE/);
  });
});

describe("parseServerConfig phase 2 settings", () => {
  it("defaults rate limits and keeps link extraction disabled", () => {
    const config = parseServerConfig(BASE_ENV);
    expect(config.rateLimit).toEqual({
      convert: { limit: 10, windowSeconds: 600 },
      extract: { limit: 5, windowSeconds: 600 },
      read: { limit: 240, windowSeconds: 60 },
    });
    expect(config.extraction).toEqual({
      enabled: false,
      thirdPartyBaseUrl: "https://ssstwitter.com/",
      timeoutMs: 30_000,
    });
  });

  it("honours rate limit and extraction overrides", () => {
    const config = parseServerConfig({
      ...BASE_ENV,
      RATE_LIMIT_CONVERT_MAX: "3",
      RATE_LIMIT_CONVERT_WINDOW_SECONDS: "120",
      RATE_LIMIT_EXTRACT_MAX: "2",
      RATE_LIMIT_EXTRACT_WINDOW_SECONDS: "30",
      RATE_LIMIT_READ_MAX: "50",
      RATE_LIMIT_READ_WINDOW_SECONDS: "10",
      EXTRACTION_ENABLED: "true",
      EXTRACTION_THIRD_PARTY_BASE_URL: "https://downloader.example/",
      EXTRACTION_TIMEOUT_MS: "15000",
    });
    expect(config.rateLimit).toEqual({
      convert: { limit: 3, windowSeconds: 120 },
      extract: { limit: 2, windowSeconds: 30 },
      read: { limit: 50, windowSeconds: 10 },
    });
    expect(config.extraction).toEqual({
      enabled: true,
      thirdPartyBaseUrl: "https://downloader.example/",
      timeoutMs: 15_000,
    });
  });

  it("normalizes the extraction base URL and falls back to the default when blank", () => {
    expect(
      parseServerConfig({ ...BASE_ENV, EXTRACTION_THIRD_PARTY_BASE_URL: "https://downloader.example" }).extraction
        .thirdPartyBaseUrl,
    ).toBe("https://downloader.example/");
    expect(
      parseServerConfig({ ...BASE_ENV, EXTRACTION_THIRD_PARTY_BASE_URL: "   " }).extraction.thirdPartyBaseUrl,
    ).toBe("https://ssstwitter.com/");
  });

  it("rejects non-http extraction URLs and out-of-range rate limit / timeout values", () => {
    const error = captureConfigError({
      ...BASE_ENV,
      EXTRACTION_THIRD_PARTY_BASE_URL: "ftp://downloader.example/",
      EXTRACTION_TIMEOUT_MS: "10",
      RATE_LIMIT_CONVERT_MAX: "0",
      RATE_LIMIT_EXTRACT_WINDOW_SECONDS: "999999999",
      RATE_LIMIT_READ_MAX: "1.5",
    });
    const text = error.issues.join("\n");
    expect(text).toMatch(/EXTRACTION_THIRD_PARTY_BASE_URL must be an http\(s\) URL/);
    expect(text).toMatch(/EXTRACTION_TIMEOUT_MS/);
    expect(text).toMatch(/RATE_LIMIT_CONVERT_MAX/);
    expect(text).toMatch(/RATE_LIMIT_EXTRACT_WINDOW_SECONDS/);
    expect(text).toMatch(/RATE_LIMIT_READ_MAX/);
  });
});

describe("QUEUE_DRIVER and extraction flag", () => {
  it("defaults to the Redis/BullMQ driver", () => {
    const config = parseServerConfig(BASE_ENV);
    expect(config.queue).toEqual({ driver: "redis" });
    expect(config.redis.url).toBe("redis://127.0.0.1:6379");
  });

  it("allows the Postgres-only driver without REDIS_URL", () => {
    const config = parseServerConfig({
      DATABASE_URL: BASE_ENV.DATABASE_URL,
      QUEUE_DRIVER: "postgres",
      EXTRACTION_ENABLED: "true",
    });
    expect(config.queue).toEqual({ driver: "postgres" });
    expect(config.redis.url).toBe("");
    expect(config.extraction.enabled).toBe(true);
  });

  it("still validates REDIS_URL when the Postgres driver is combined with one", () => {
    const error = captureConfigError({
      DATABASE_URL: BASE_ENV.DATABASE_URL,
      QUEUE_DRIVER: "postgres",
      REDIS_URL: "http://localhost:6379",
    });
    expect(error.issues.join("\n")).toMatch(/REDIS_URL must start with redis/);
  });

  it("rejects an unknown queue driver", () => {
    const error = captureConfigError({ ...BASE_ENV, QUEUE_DRIVER: "sqs" });
    expect(error.issues.join("\n")).toMatch(/QUEUE_DRIVER must be either "redis" or "postgres"/);
  });

  it("reads only the link-extraction flag via parseExtractionEnabled", () => {
    expect(parseExtractionEnabled({})).toBe(false);
    expect(parseExtractionEnabled({ EXTRACTION_ENABLED: "false" })).toBe(false);
    expect(parseExtractionEnabled({ EXTRACTION_ENABLED: "true" })).toBe(true);
    expect(parseExtractionEnabled({ EXTRACTION_ENABLED: "1" })).toBe(true);
    expect(parseExtractionEnabled({ EXTRACTION_ENABLED: "on" })).toBe(true);
    expect(parseExtractionEnabled({ EXTRACTION_ENABLED: "off" })).toBe(false);
    expect(parseExtractionEnabled({ EXTRACTION_ENABLED: "maybe" })).toBe(false);
  });
});

describe("loadServerConfig", () => {
  it("caches configuration for the process environment and can be reset", () => {
    resetServerConfigCache();
    const original = { ...process.env };
    try {
      Object.assign(process.env, { DATABASE_URL: BASE_ENV.DATABASE_URL, REDIS_URL: BASE_ENV.REDIS_URL });
      const first = loadServerConfig();
      const second = loadServerConfig();
      expect(second).toBe(first);
      resetServerConfigCache();
      expect(loadServerConfig()).not.toBe(first);
    } finally {
      for (const key of Object.keys(process.env)) {
        if (!(key in original)) delete process.env[key];
      }
      Object.assign(process.env, original);
      resetServerConfigCache();
    }
  });

  it("does not cache explicitly supplied environments", () => {
    const first = loadServerConfig({ ...BASE_ENV, WORKER_CONCURRENCY: "1" });
    const second = loadServerConfig({ ...BASE_ENV, WORKER_CONCURRENCY: "2" });
    expect(first.worker.concurrency).toBe(1);
    expect(second.worker.concurrency).toBe(2);
  });
});
