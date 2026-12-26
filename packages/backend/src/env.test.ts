import { mkdtempSync, mkdirSync, rmSync, writeFileSync } from "node:fs";
import os from "node:os";
import path from "node:path";
import { afterEach, describe, expect, it } from "vitest";
import { loadRepoEnv, parseEnvFile } from "./env";

const tempDirs: string[] = [];

function makeTempRepo(files: Record<string, string>): string {
  const dir = mkdtempSync(path.join(os.tmpdir(), "wa-env-test-"));
  tempDirs.push(dir);
  mkdirSync(dir, { recursive: true });
  for (const [name, content] of Object.entries(files)) {
    writeFileSync(path.join(dir, name), content, "utf8");
  }
  return dir;
}

afterEach(() => {
  for (const dir of tempDirs.splice(0)) rmSync(dir, { recursive: true, force: true });
});

describe("parseEnvFile", () => {
  it("parses plain, quoted, exported and commented values", () => {
    const values = parseEnvFile(
      [
        "# comment",
        "",
        "QUEUE_DRIVER=postgres",
        "export EXTRACTION_ENABLED=true",
        'QUOTED="hello world"',
        "SINGLE='keep # hash'",
        "TRAILING=value   # trailing comment",
        "EMPTY=",
        "SPACED = around ",
        "not a valid line",
        "1INVALID=x",
      ].join("\r\n"),
    );
    expect(values).toEqual({
      QUEUE_DRIVER: "postgres",
      EXTRACTION_ENABLED: "true",
      QUOTED: "hello world",
      SINGLE: "keep # hash",
      TRAILING: "value",
      EMPTY: "",
      SPACED: "around",
    });
  });

  it("unescapes double-quoted values", () => {
    expect(parseEnvFile('A="line1\\nline2\\t\\"quoted\\""').A).toBe('line1\nline2\t"quoted"');
  });
});

describe("loadRepoEnv", () => {
  it("loads .env.local then .env from the repo root and reports what it applied", () => {
    const repoRoot = makeTempRepo({
      ".env": "QUEUE_DRIVER=postgres\nDATABASE_URL=postgres://from-env/db\nEXTRACTION_ENABLED=true\n",
      ".env.local": "QUEUE_DRIVER=redis\nDATABASE_URL=postgres://from-local/db\n",
    });
    const env: NodeJS.ProcessEnv = {};

    const result = loadRepoEnv({ repoRoot, env });

    expect(result.loadedFiles).toEqual([path.join(repoRoot, ".env.local"), path.join(repoRoot, ".env")]);
    // `.env.local` wins over `.env`, and `.env` only fills missing keys.
    expect(env.QUEUE_DRIVER).toBe("redis");
    expect(env.DATABASE_URL).toBe("postgres://from-local/db");
    expect(env.EXTRACTION_ENABLED).toBe("true");
    expect(result.appliedKeys.sort()).toEqual(["DATABASE_URL", "EXTRACTION_ENABLED", "QUEUE_DRIVER"]);
  });

  it("never overrides variables that are already set (real env or app-local files win)", () => {
    const repoRoot = makeTempRepo({
      ".env": "EXTRACTION_ENABLED=false\nREDIS_URL=redis://from-root\n",
    });
    const env: NodeJS.ProcessEnv = { EXTRACTION_ENABLED: "true" };

    const result = loadRepoEnv({ repoRoot, env });

    expect(env.EXTRACTION_ENABLED).toBe("true");
    expect(env.REDIS_URL).toBe("redis://from-root");
    expect(result.appliedKeys).toEqual(["REDIS_URL"]);
  });

  it("ignores missing files and returns an empty result", () => {
    const repoRoot = makeTempRepo({});
    const env: NodeJS.ProcessEnv = {};
    expect(loadRepoEnv({ repoRoot, env })).toEqual({ loadedFiles: [], appliedKeys: [] });
    expect(env).toEqual({});
  });

  it("sets empty values so an empty assignment in .env is visible to callers", () => {
    const repoRoot = makeTempRepo({ ".env": "REDIS_URL=\n" });
    const env: NodeJS.ProcessEnv = {};
    loadRepoEnv({ repoRoot, env });
    expect(env.REDIS_URL).toBe("");
  });
});
