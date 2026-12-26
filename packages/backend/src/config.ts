import { existsSync } from "node:fs";
import path from "node:path";
import { RETENTION } from "@whatsapp-sticker/shared";

/** Thrown when required environment variables are missing or malformed. */
export class ConfigError extends Error {
  readonly issues: string[];

  constructor(issues: string[]) {
    super(`Invalid server configuration:\n${issues.map((issue) => ` - ${issue}`).join("\n")}`);
    this.name = "ConfigError";
    this.issues = issues;
  }
}

export interface DatabaseConfig {
  url: string;
  ssl: boolean;
}

export interface LocalStorageConfig {
  driver: "local";
  /** Directory backing the local object-storage stand-in. */
  localDir: string;
  signingSecret: string;
  /** URL prefix served by the web app's local-storage route handler. */
  publicPath: string;
}

export interface R2StorageConfig {
  driver: "r2";
  accountId: string;
  bucket: string;
  accessKeyId: string;
  secretAccessKey: string;
  endpoint: string;
  forcePathStyle: boolean;
}

export type StorageConfig = LocalStorageConfig | R2StorageConfig;

/**
 * How background work is queued between the web app and the worker.
 * - `redis`: BullMQ on Redis (the deployed architecture; needs REDIS_URL).
 * - `postgres`: Redis-free mode. The worker polls the `conversions` table and
 *   rate limits are stored in the shared Postgres `rate_limits` table, so it
 *   works locally and on serverless web instances without Redis or BullMQ.
 */
export type QueueDriver = "redis" | "postgres";

export interface RateLimitRuleConfig {
  /** Maximum requests allowed per client inside one window. */
  limit: number;
  windowSeconds: number;
}

export interface ServerConfig {
  env: "development" | "test" | "production";
  database: DatabaseConfig;
  /** `driver` selects BullMQ/Redis or the Postgres-only local mode. */
  queue: { driver: QueueDriver };
  /** Empty when `queue.driver` is `postgres` and REDIS_URL is not set. */
  redis: { url: string };
  storage: StorageConfig;
  security: {
    signingSecret: string;
    deleteTokenSecret: string;
    signedUrlTtlSeconds: number;
  };
  retention: {
    temporaryAssetHours: number;
    abandonedJobHours: number;
    cleanupIntervalMinutes: number;
    cleanupBatchSize: number;
  };
  worker: { concurrency: number };
  rateLimit: {
    convert: RateLimitRuleConfig;
    extract: RateLimitRuleConfig;
    read: RateLimitRuleConfig;
  };
  extraction: {
    /** Master feature flag and kill switch for `/api/extract`. Off by default. */
    enabled: boolean;
    /** Base URL of the third-party downloader used for X/Twitter links. */
    thirdPartyBaseUrl: string;
    /** End-to-end budget for one extraction (page fetch + media download). */
    timeoutMs: number;
  };
}

export type ServerEnv = Record<string, string | undefined>;

const DEV_SIGNING_SECRET = "local-dev-only-storage-signing-secret";
const DEV_DELETE_TOKEN_SECRET = "local-dev-only-delete-token-secret";

function parseBooleanEnv(value: string | undefined, fallback: boolean): boolean {
  if (value === undefined || value.trim() === "") return fallback;
  const normalized = value.trim().toLowerCase();
  if (["1", "true", "yes", "on"].includes(normalized)) return true;
  if (["0", "false", "no", "off"].includes(normalized)) return false;
  return fallback;
}

/**
 * Just the link-extraction kill switch, without validating the rest of the
 * server config. Used by `GET /api/capabilities` so the UI can tell whether
 * extraction is enabled even when (for example) Redis is not configured yet.
 */
export function parseExtractionEnabled(env: ServerEnv = process.env): boolean {
  return parseBooleanEnv(env.EXTRACTION_ENABLED, false);
}

function parsePositiveInteger(
  env: ServerEnv,
  name: string,
  fallback: number,
  issues: string[],
  bounds: { min?: number; max?: number } = {},
): number {
  const raw = env[name]?.trim();
  if (raw === undefined || raw === "") return fallback;
  const value = Number(raw);
  const min = bounds.min ?? 1;
  const max = bounds.max ?? Number.MAX_SAFE_INTEGER;
  if (!Number.isInteger(value) || value < min || value > max) {
    issues.push(`${name} must be an integer between ${min} and ${max}`);
    return fallback;
  }
  return value;
}

function parseHttpUrlEnv(
  env: ServerEnv,
  name: string,
  fallback: string,
  issues: string[],
): string {
  const raw = env[name]?.trim();
  if (raw === undefined || raw === "") return fallback;
  try {
    const parsed = new URL(raw);
    if (parsed.protocol !== "http:" && parsed.protocol !== "https:") {
      issues.push(`${name} must be an http(s) URL`);
      return fallback;
    }
    return parsed.toString();
  } catch {
    issues.push(`${name} must be a valid http(s) URL`);
    return fallback;
  }
}

/**
 * Walk up from `startDir` to the pnpm workspace root (the directory holding
 * `pnpm-workspace.yaml`). Falls back to `startDir` when no marker is found.
 */
function findWorkspaceRoot(startDir: string): string {
  const resolvedStart = path.resolve(startDir);
  let current = resolvedStart;
  for (let depth = 0; depth < 8; depth += 1) {
    if (existsSync(path.join(current, "pnpm-workspace.yaml"))) return current;
    const parent = path.dirname(current);
    if (parent === current) break;
    current = parent;
  }
  return resolvedStart;
}

/**
 * Local object storage directory.
 *
 * The default must be the same bucket for every process: the web app runs from
 * `apps/web`, the worker from `apps/worker`, and `pnpm exec` does not set
 * `INIT_CWD`, yet all of them need to see each other's files. So the default
 * is `<workspace root>/.data/storage`, where the workspace root comes from
 * `INIT_CWD` when pnpm set it, otherwise from walking up from the current
 * working directory to `pnpm-workspace.yaml`.
 *
 * An explicitly configured relative `STORAGE_LOCAL_DIR` is resolved against
 * `INIT_CWD` or the current working directory; an absolute value is used as-is.
 */
function resolveLocalStorageDir(env: ServerEnv): string {
  const configured = env.STORAGE_LOCAL_DIR?.trim();
  if (configured) {
    const baseDir = env.INIT_CWD?.trim() || process.cwd();
    return path.resolve(baseDir, configured);
  }
  const baseDir = env.INIT_CWD?.trim() || findWorkspaceRoot(process.cwd());
  return path.join(baseDir, ".data", "storage");
}

/** Parse just the database settings (used by the migration script). */
export function parseDatabaseConfig(env: ServerEnv = process.env): DatabaseConfig {
  const issues: string[] = [];
  const url = env.DATABASE_URL?.trim();
  if (!url) issues.push("DATABASE_URL is required");
  else if (!/^postgres(ql)?:\/\//i.test(url)) issues.push("DATABASE_URL must start with postgres:// or postgresql://");
  const ssl = parseBooleanEnv(env.DATABASE_SSL, false);
  if (issues.length > 0) throw new ConfigError(issues);
  return { url: url as string, ssl };
}

/**
 * Parse and validate the server environment. All problems are collected into
 * a single `ConfigError` so a misconfigured deployment fails with a complete
 * list instead of one variable at a time.
 */
export function parseServerConfig(env: ServerEnv = process.env): ServerConfig {
  const issues: string[] = [];
  const nodeEnvRaw = env.NODE_ENV?.trim() || "development";
  const mode: ServerConfig["env"] =
    nodeEnvRaw === "production" ? "production" : nodeEnvRaw === "test" ? "test" : "development";
  const isProduction = mode === "production";

  // ---- Database ---------------------------------------------------------------
  let database: DatabaseConfig = { url: "", ssl: false };
  try {
    database = parseDatabaseConfig(env);
  } catch (error) {
    if (error instanceof ConfigError) issues.push(...error.issues);
    else throw error;
  }

  // ---- Queue driver + Redis -----------------------------------------------------
  const queueDriverRaw = env.QUEUE_DRIVER?.trim().toLowerCase() || "redis";
  let queue: ServerConfig["queue"];
  if (queueDriverRaw === "redis" || queueDriverRaw === "postgres") {
    queue = { driver: queueDriverRaw };
  } else {
    issues.push('QUEUE_DRIVER must be either "redis" or "postgres"');
    queue = { driver: "redis" };
  }
  const redisUrl = env.REDIS_URL?.trim() ?? "";
  if (queue.driver === "redis") {
    if (!redisUrl) issues.push("REDIS_URL is required");
    else if (!/^rediss?:\/\//i.test(redisUrl)) issues.push("REDIS_URL must start with redis:// or rediss://");
  } else if (redisUrl && !/^rediss?:\/\//i.test(redisUrl)) {
    issues.push("REDIS_URL must start with redis:// or rediss://");
  }

  // ---- Secrets ------------------------------------------------------------------
  const signingSecret = env.STORAGE_SIGNING_SECRET?.trim() || (isProduction ? "" : DEV_SIGNING_SECRET);
  if (!signingSecret) issues.push("STORAGE_SIGNING_SECRET is required in production");
  else if (isProduction && signingSecret.length < 32) {
    issues.push("STORAGE_SIGNING_SECRET must be at least 32 characters in production");
  }

  const deleteTokenSecret = env.STICKER_DELETE_SECRET?.trim() || (isProduction ? "" : DEV_DELETE_TOKEN_SECRET);
  if (!deleteTokenSecret) issues.push("STICKER_DELETE_SECRET is required in production");
  else if (isProduction && deleteTokenSecret.length < 32) {
    issues.push("STICKER_DELETE_SECRET must be at least 32 characters in production");
  }

  // ---- Object storage -------------------------------------------------------------
  const driverRaw = env.STORAGE_DRIVER?.trim() || "local";
  let storage: StorageConfig;
  if (driverRaw === "r2") {
    const accountId = env.R2_ACCOUNT_ID?.trim() ?? "";
    const bucket = env.R2_BUCKET?.trim() ?? "";
    const accessKeyId = env.R2_ACCESS_KEY_ID?.trim() ?? "";
    const secretAccessKey = env.R2_SECRET_ACCESS_KEY?.trim() ?? "";
    const explicitEndpoint = env.R2_ENDPOINT?.trim() ?? "";
    if (!bucket) issues.push("R2_BUCKET is required when STORAGE_DRIVER=r2");
    if (!accessKeyId) issues.push("R2_ACCESS_KEY_ID is required when STORAGE_DRIVER=r2");
    if (!secretAccessKey) issues.push("R2_SECRET_ACCESS_KEY is required when STORAGE_DRIVER=r2");
    if (!accountId && !explicitEndpoint) {
      issues.push("R2_ACCOUNT_ID (or R2_ENDPOINT) is required when STORAGE_DRIVER=r2");
    }
    const endpoint = explicitEndpoint || (accountId ? `https://${accountId}.r2.cloudflarestorage.com` : "");
    storage = {
      driver: "r2",
      accountId,
      bucket,
      accessKeyId,
      secretAccessKey,
      endpoint,
      forcePathStyle: parseBooleanEnv(env.R2_FORCE_PATH_STYLE, false),
    };
  } else if (driverRaw === "local") {
    storage = {
      driver: "local",
      localDir: resolveLocalStorageDir(env),
      signingSecret,
      publicPath: env.STORAGE_PUBLIC_PATH?.trim() || "/api/local-storage",
    };
  } else {
    issues.push('STORAGE_DRIVER must be either "local" or "r2"');
    storage = {
      driver: "local",
      localDir: resolveLocalStorageDir(env),
      signingSecret,
      publicPath: "/api/local-storage",
    };
  }

  // ---- Retention and queue tuning ---------------------------------------------------
  const retention = {
    temporaryAssetHours: parsePositiveInteger(env, "TEMPORARY_ASSET_HOURS", RETENTION.temporaryAssetHours, issues, {
      min: 1,
      max: 24 * 30,
    }),
    abandonedJobHours: parsePositiveInteger(env, "ABANDONED_JOB_HOURS", RETENTION.abandonedJobHours, issues, {
      min: 1,
      max: 24 * 30,
    }),
    cleanupIntervalMinutes: parsePositiveInteger(env, "CLEANUP_INTERVAL_MINUTES", RETENTION.cleanupIntervalMinutes, issues, {
      min: 1,
      max: 24 * 60,
    }),
    cleanupBatchSize: parsePositiveInteger(env, "CLEANUP_BATCH_SIZE", RETENTION.cleanupBatchSize, issues, {
      min: 1,
      max: 1000,
    }),
  };

  const security = {
    signingSecret,
    deleteTokenSecret,
    signedUrlTtlSeconds: parsePositiveInteger(env, "SIGNED_URL_TTL_SECONDS", RETENTION.signedUrlTtlSeconds, issues, {
      min: 10,
      max: 24 * 60 * 60,
    }),
  };

  const worker = {
    concurrency: parsePositiveInteger(env, "WORKER_CONCURRENCY", 1, issues, { min: 1, max: 8 }),
  };

  const rateLimit = {
    convert: {
      limit: parsePositiveInteger(env, "RATE_LIMIT_CONVERT_MAX", 10, issues, { min: 1, max: 100_000 }),
      windowSeconds: parsePositiveInteger(env, "RATE_LIMIT_CONVERT_WINDOW_SECONDS", 600, issues, {
        min: 1,
        max: 86_400,
      }),
    },
    extract: {
      limit: parsePositiveInteger(env, "RATE_LIMIT_EXTRACT_MAX", 5, issues, { min: 1, max: 100_000 }),
      windowSeconds: parsePositiveInteger(env, "RATE_LIMIT_EXTRACT_WINDOW_SECONDS", 600, issues, {
        min: 1,
        max: 86_400,
      }),
    },
    read: {
      limit: parsePositiveInteger(env, "RATE_LIMIT_READ_MAX", 240, issues, { min: 1, max: 1_000_000 }),
      windowSeconds: parsePositiveInteger(env, "RATE_LIMIT_READ_WINDOW_SECONDS", 60, issues, {
        min: 1,
        max: 86_400,
      }),
    },
  };

  const extraction = {
    enabled: parseExtractionEnabled(env),
    thirdPartyBaseUrl: parseHttpUrlEnv(env, "EXTRACTION_THIRD_PARTY_BASE_URL", "https://ssstwitter.com/", issues),
    timeoutMs: parsePositiveInteger(env, "EXTRACTION_TIMEOUT_MS", 30_000, issues, { min: 1_000, max: 120_000 }),
  };

  if (issues.length > 0) throw new ConfigError(issues);
  return {
    env: mode,
    database,
    queue,
    redis: { url: redisUrl },
    storage,
    security,
    retention,
    worker,
    rateLimit,
    extraction,
  };
}

let cached: ServerConfig | null = null;

/** Process-wide configuration, parsed once on first use. */
export function loadServerConfig(env: ServerEnv = process.env): ServerConfig {
  if (env === process.env) {
    cached ??= parseServerConfig(env);
    return cached;
  }
  return parseServerConfig(env);
}

/** Drop the cached configuration (tests, config reload). */
export function resetServerConfigCache(): void {
  cached = null;
}
