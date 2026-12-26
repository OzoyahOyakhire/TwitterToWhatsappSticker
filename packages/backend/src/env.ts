import { existsSync, readFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

/**
 * Repository root, resolved from this file's location
 * (`packages/backend/src/env.ts` → three directories up). Uses `path.resolve`
 * rather than `new URL(..., import.meta.url)` so bundlers do not mistake the
 * literal for an asset reference.
 */
export const REPO_ROOT = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "../../..");

/** Files loaded by {@link loadRepoEnv}, highest precedence first. */
export const REPO_ENV_FILES = [".env.local", ".env"] as const;

/**
 * Parse the subset of `.env` syntax this project uses: `KEY=value`, optional
 * `export ` prefix, `#` comments, single/double quoted values and empty values.
 * It is deliberately not a full dotenv implementation.
 */
export function parseEnvFile(content: string): Record<string, string> {
  const values: Record<string, string> = {};
  for (const rawLine of content.split(/\r?\n/)) {
    let line = rawLine.trim();
    if (line === "" || line.startsWith("#")) continue;
    if (line.startsWith("export ")) line = line.slice("export ".length).trim();
    const separator = line.indexOf("=");
    if (separator <= 0) continue;
    const key = line.slice(0, separator).trim();
    if (!/^[A-Za-z_][A-Za-z0-9_]*$/.test(key)) continue;
    const quote = line[separator + 1];
    if (quote === '"' || quote === "'") {
      const value = line.slice(separator + 1).trim();
      if (value.length >= 2 && value.endsWith(quote)) {
        const inner = value.slice(1, -1);
        values[key] =
          quote === '"'
            ? inner
                .replace(/\\n/g, "\n")
                .replace(/\\r/g, "\r")
                .replace(/\\t/g, "\t")
                .replace(/\\"/g, '"')
                .replace(/\\\\/g, "\\")
            : inner;
      }
      continue;
    }
    let value = line.slice(separator + 1).trim();
    const comment = value.search(/\s#/);
    if (comment !== -1) value = value.slice(0, comment).trim();
    values[key] = value;
  }
  return values;
}

export interface LoadRepoEnvOptions {
  /** Where to look for the env files (defaults to the repository root). */
  repoRoot?: string;
  /** Target environment (defaults to `process.env`). */
  env?: NodeJS.ProcessEnv;
  /** Candidate files, highest precedence first. */
  files?: readonly string[];
}

export interface LoadRepoEnvResult {
  /** Absolute paths of the files that were read. */
  loadedFiles: string[];
  /** Variable names that were copied into the target environment. */
  appliedKeys: string[];
}

/**
 * Load the repository-root `.env.local` and `.env` files into `env`.
 *
 * Local development runs the web app (`apps/web`) and the worker
 * (`apps/worker`) from different package directories, and neither would
 * otherwise read a `.env` at the repository root. Both processes call this
 * explicitly so one root `.env` configures the whole workspace, including the
 * CLI scripts (`db:migrate`, `cleanup:once`, `seed:local`, `extract:local`).
 *
 * Variables that are already set in `env` always win, so real shell/CI
 * variables (and Next.js's own `apps/web/.env*` files when loaded first) take
 * precedence over the root files.
 */
export function loadRepoEnv(options: LoadRepoEnvOptions = {}): LoadRepoEnvResult {
  const env = options.env ?? process.env;
  const repoRoot = options.repoRoot ?? REPO_ROOT;
  const files = options.files ?? REPO_ENV_FILES;
  const loadedFiles: string[] = [];
  const appliedKeys: string[] = [];

  for (const file of files) {
    const filePath = path.resolve(repoRoot, file);
    if (!existsSync(filePath)) continue;
    let content: string;
    try {
      content = readFileSync(filePath, "utf8");
    } catch {
      continue;
    }
    loadedFiles.push(filePath);
    const values = parseEnvFile(content);
    for (const [key, value] of Object.entries(values)) {
      if (env[key] !== undefined) continue;
      env[key] = value;
      appliedKeys.push(key);
    }
  }

  return { loadedFiles, appliedKeys };
}
