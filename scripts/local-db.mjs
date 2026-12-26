#!/usr/bin/env node
/**
 * Repo-local PostgreSQL cluster helper for development.
 *
 *   node scripts/local-db.mjs start    # initdb (first run) + start + createdb
 *   node scripts/local-db.mjs stop
 *   node scripts/local-db.mjs status
 *
 * Creates a throwaway cluster in `.data/pg` (gitignored) with trust auth on
 * 127.0.0.1:55432 and a `whatsapp_sticker` database, so local use never needs
 * the password of the machine's PostgreSQL service. Uses the PostgreSQL
 * binaries already installed on this machine (PostgreSQL 18 on Windows, or
 * `initdb`/`pg_ctl` on PATH, or `PG_BIN=/path/to/bin`).
 *
 * Matches the default `.env` written for local development:
 *   QUEUE_DRIVER=postgres
 *   DATABASE_URL=postgres://postgres@127.0.0.1:55432/whatsapp_sticker
 */
import { spawnSync } from "node:child_process";
import { existsSync, mkdirSync, readdirSync, appendFileSync } from "node:fs";
import path from "node:path";
import { fileURLToPath } from "node:url";

const repoRoot = path.resolve(path.dirname(fileURLToPath(import.meta.url)), "..");
const dataDir = path.join(repoRoot, ".data", "pg");
const logFile = path.join(repoRoot, ".data", "pg.log");
const port = process.env.LOCAL_PG_PORT ?? "55432";
const database = "whatsapp_sticker";
const user = "postgres";
const isWindows = process.platform === "win32";
const exe = (name) => (isWindows ? `${name}.exe` : name);

function findPgBin() {
  if (process.env.PG_BIN) return process.env.PG_BIN;

  const onPath = spawnSync(exe("pg_ctl"), ["--version"], { stdio: "ignore" });
  if (onPath.status === 0) return ""; // binaries are on PATH

  const candidates = [];
  if (isWindows) {
    for (const base of [process.env.ProgramFiles ?? "C:\\Program Files", "C:\\Program Files (x86)"]) {
      const pgRoot = path.join(base, "PostgreSQL");
      if (!existsSync(pgRoot)) continue;
      const versions = readdirSync(pgRoot)
        .filter((name) => /^\d+$/.test(name))
        .sort((a, b) => Number(b) - Number(a));
      for (const version of versions) candidates.push(path.join(pgRoot, version, "bin"));
    }
  } else {
    candidates.push("/usr/lib/postgresql/18/bin", "/usr/lib/postgresql/17/bin", "/usr/lib/postgresql/16/bin", "/usr/local/pgsql/bin", "/opt/homebrew/bin");
  }
  for (const dir of candidates) {
    if (existsSync(path.join(dir, exe("pg_ctl")))) return dir;
  }
  return null;
}

const pgBin = findPgBin();
if (pgBin === null) {
  console.error("Could not find PostgreSQL binaries. Install PostgreSQL or set PG_BIN to its bin directory.");
  process.exit(1);
}
if (pgBin !== "") process.env.PATH = `${pgBin}${path.delimiter}${process.env.PATH ?? ""}`;

function run(command, args, options = {}) {
  const result = spawnSync(command, args, { stdio: "inherit", ...options });
  if (result.error) throw result.error;
  return result.status ?? 1;
}

function runQuiet(command, args) {
  return spawnSync(command, args, { stdio: "ignore" }).status === 0;
}

function isRunning() {
  return runQuiet(exe("pg_ctl"), ["-D", dataDir, "status"]);
}

function initialized() {
  return existsSync(path.join(dataDir, "PG_VERSION"));
}

function databaseExists() {
  const result = spawnSync(
    exe("psql"),
    ["-h", "127.0.0.1", "-p", port, "-U", user, "-d", "postgres", "-tAc", `select 1 from pg_database where datname = '${database}'`],
    { encoding: "utf8" },
  );
  return result.status === 0 && (result.stdout ?? "").trim() === "1";
}

function start() {
  mkdirSync(path.dirname(logFile), { recursive: true });
  if (!initialized()) {
    mkdirSync(dataDir, { recursive: true });
    console.log(`[local-db] initializing a new PostgreSQL cluster in ${dataDir}`);
    const status = run(exe("initdb"), ["-D", dataDir, "-U", user, "-A", "trust", "-E", "UTF8", "--locale=C"]);
    if (status !== 0) process.exit(status);
    appendFileSync(
      path.join(dataDir, "postgresql.conf"),
      `\n# Added by scripts/local-db.mjs\nport = ${port}\nlisten_addresses = '127.0.0.1'\n`,
    );
  }

  if (!isRunning()) {
    console.log(`[local-db] starting PostgreSQL on 127.0.0.1:${port}`);
    // Detach the server from this process's stdio: postgres inherits the handles
    // of pg_ctl, so "inherit" would keep callers (pnpm, CI, this script's pipe)
    // waiting for output EOF until the database stops. pg_ctl logs to logFile.
    const started = spawnSync(exe("pg_ctl"), ["-D", dataDir, "-l", logFile, "-w", "start"], { stdio: "ignore" });
    if (started.error) throw started.error;
    if (started.status !== 0) {
      console.error(`[local-db] pg_ctl start failed; see ${logFile}`);
      process.exit(started.status ?? 1);
    }
  } else {
    console.log(`[local-db] already running on 127.0.0.1:${port}`);
  }

  if (!databaseExists()) {
    console.log(`[local-db] creating database ${database}`);
    const created = run(exe("createdb"), ["-h", "127.0.0.1", "-p", port, "-U", user, database]);
    // Another process may have created it between the check and createdb.
    if (created !== 0 && !databaseExists()) process.exit(created);
  }

  console.log(`[local-db] ready: postgres://${user}@127.0.0.1:${port}/${database}`);
  console.log("[local-db] next: pnpm db:migrate   (then pnpm dev and pnpm dev:worker)");
}

function stop() {
  if (!initialized() || !isRunning()) {
    console.log("[local-db] not running");
    return;
  }
  const status = run(exe("pg_ctl"), ["-D", dataDir, "-m", "fast", "-w", "stop"]);
  process.exit(status);
}

function status() {
  if (!initialized()) {
    console.log("[local-db] not initialized (run: pnpm local:db:start)");
    process.exitCode = 3;
    return;
  }
  if (isRunning()) {
    console.log(`[local-db] running on 127.0.0.1:${port} (data: ${dataDir})`);
  } else {
    console.log("[local-db] initialized but stopped (run: pnpm local:db:start)");
    process.exitCode = 3;
  }
}

const command = process.argv[2] ?? "start";
if (command === "start") start();
else if (command === "stop") stop();
else if (command === "status") status();
else {
  console.error("Usage: node scripts/local-db.mjs <start|stop|status>");
  process.exit(2);
}
