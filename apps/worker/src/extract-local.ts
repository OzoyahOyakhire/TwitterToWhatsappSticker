/**
 * One-shot local link extractor + converter.
 *
 * Runs the same extraction provider chain (direct media links + the
 * third-party X/Twitter downloader) and the same FFmpeg converter as the
 * worker, entirely in-process. No Redis, BullMQ or PostgreSQL is involved:
 * downloaded media goes into a throwaway LocalObjectStorage directory, the
 * finished sticker `.webp` is written to disk and the throwaway directory is
 * removed again.
 */
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  createConfiguredExtractionService,
  ExtractionError,
  type ExtractionService,
} from "@whatsapp-sticker/backend/extraction";
import {
  LocalObjectStorage,
  SOURCE_FORMAT_INFO,
  STICKER_SPEC,
  UPLOAD_LIMITS,
  detectSourceFormat,
  sourceObjectKey,
  type SourceFormat,
} from "@whatsapp-sticker/shared";
import { getFfmpegBinaries } from "./binaries";
import { WorkerError } from "./errors";
import { convertToSticker, type ConversionEvent } from "./pipeline";

export const EXTRACT_LOCAL_USAGE = `Usage: pnpm --filter @whatsapp-sticker/worker extract:local <url> [options]

Download an animation through the extraction providers (direct media links and
X/Twitter links via the third-party downloader), convert it with the normal
sticker pipeline and save the .webp locally. Needs no Redis, BullMQ or Postgres.

Options:
  --out <file>     Where to write the .webp (default: ./whatsapp-sticker-<id>.webp)
  --trim <sec>     Maximum sticker length, 0-10 seconds (default: 10)
  --json           Print a machine-readable JSON summary on stdout
  -h, --help       Show this help

Environment:
  EXTRACTION_THIRD_PARTY_BASE_URL  Downloader base URL (default https://ssstwitter.com/)
  EXTRACTION_TIMEOUT_MS            End-to-end extraction timeout, 1000-120000 ms (default 30000)
  FFMPEG_PATH / FFPROBE_PATH       Override the bundled binaries`;

export interface ExtractLocalArgs {
  url: string;
  outPath?: string;
  trimSeconds: number;
  json: boolean;
}

export type ParseExtractLocalArgsResult =
  | { ok: true; args: ExtractLocalArgs }
  | { ok: false; error: string; help?: boolean };

/** Parse CLI arguments (everything after the script name). */
export function parseExtractLocalArgs(argv: readonly string[]): ParseExtractLocalArgsResult {
  const args = argv[0] === "--" ? argv.slice(1) : [...argv];
  const positionals: string[] = [];
  let outPath: string | undefined;
  let trimSeconds: number = STICKER_SPEC.maxDurationSeconds;
  let json = false;

  for (let index = 0; index < args.length; index += 1) {
    const arg = args[index];
    if (arg === undefined) continue;
    if (arg === "-h" || arg === "--help") return { ok: false, error: "", help: true };
    if (arg === "--json") {
      json = true;
      continue;
    }
    if (arg === "--out" || arg === "--trim") {
      const value = args[index + 1];
      if (value === undefined || value.startsWith("--")) {
        return { ok: false, error: `Missing value for ${arg}` };
      }
      index += 1;
      if (arg === "--out") {
        if (value.trim() === "") return { ok: false, error: "--out must not be empty" };
        outPath = value;
      } else {
        const parsed = Number(value);
        if (!Number.isFinite(parsed) || parsed <= 0 || parsed > STICKER_SPEC.maxDurationSeconds) {
          return { ok: false, error: `--trim must be a number greater than 0 and at most ${STICKER_SPEC.maxDurationSeconds}` };
        }
        trimSeconds = parsed;
      }
      continue;
    }
    if (arg.startsWith("-")) return { ok: false, error: `Unknown option: ${arg}` };
    positionals.push(arg);
  }

  if (positionals.length === 0) return { ok: false, error: "A link is required." };
  if (positionals.length > 1) return { ok: false, error: "Only one link can be processed per run." };
  const url = positionals[0];
  if (url === undefined) return { ok: false, error: "A link is required." };
  return {
    ok: true,
    args: { url, ...(outPath !== undefined ? { outPath } : {}), trimSeconds, json },
  };
}

/** Failure surfaced by the CLI with an API-style error code. */
export class ExtractLocalError extends Error {
  readonly code: string;

  constructor(code: string, message: string, options: { cause?: unknown } = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ExtractLocalError";
    this.code = code;
  }
}

export interface ExtractLocalSummary {
  url: string;
  outputPath: string;
  sourceFormat: SourceFormat;
  sourcePlatform: string;
  sourceBytes: number;
  sizeBytes: number;
  width: number;
  height: number;
  durationSeconds: number;
  frameCount: number;
  hasAlpha: boolean;
  quality: number;
  compressionLevel: number;
  maxFps: number | null;
  attempts: number;
}

export interface ExtractLocalOptions {
  url: string;
  outPath?: string;
  trimSeconds?: number;
  cwd?: string;
  env?: Record<string, string | undefined>;
  /** Test seam: replace the provider chain. */
  extractor?: Pick<ExtractionService, "extract">;
  /** Progress/diagnostic logger (defaults to stderr). */
  log?: (line: string) => void;
}

const DEFAULT_THIRD_PARTY_BASE_URL = "https://ssstwitter.com/";
const DEFAULT_EXTRACTION_TIMEOUT_MS = 30_000;

function buildExtractorFromEnv(env: Record<string, string | undefined>): Pick<ExtractionService, "extract"> {
  const rawBase = env.EXTRACTION_THIRD_PARTY_BASE_URL?.trim() || DEFAULT_THIRD_PARTY_BASE_URL;
  let baseUrl: URL;
  try {
    baseUrl = new URL(rawBase);
  } catch {
    throw new ExtractLocalError("INVALID_URL", `EXTRACTION_THIRD_PARTY_BASE_URL is not a valid URL: ${rawBase}`);
  }
  if (baseUrl.protocol !== "http:" && baseUrl.protocol !== "https:") {
    throw new ExtractLocalError("INVALID_URL", "EXTRACTION_THIRD_PARTY_BASE_URL must be an http(s) URL");
  }

  let timeoutMs = DEFAULT_EXTRACTION_TIMEOUT_MS;
  const rawTimeout = env.EXTRACTION_TIMEOUT_MS?.trim();
  if (rawTimeout) {
    const parsed = Number(rawTimeout);
    if (Number.isFinite(parsed) && parsed >= 1_000 && parsed <= 120_000) timeoutMs = Math.floor(parsed);
  }

  return createConfiguredExtractionService({
    enabled: true,
    thirdPartyBaseUrl: baseUrl.toString(),
    timeoutMs,
  });
}

function formatBytes(bytes: number): string {
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

function describeAttempt(event: Extract<ConversionEvent, { type: "attempt" }>): string {
  const fps = event.maxFps !== null ? `/fps${event.maxFps}` : "";
  const size = event.sizeBytes !== null ? formatBytes(event.sizeBytes) : "?";
  if (event.fits) return `  attempt #${event.attempt} q${event.quality}/c${event.compressionLevel}${fps}: ${size} - fits`;
  return `  attempt #${event.attempt} q${event.quality}/c${event.compressionLevel}${fps}: ${size} - too large, trying next profile`;
}

/**
 * Extract media from `url`, convert it to a sticker and save the `.webp`.
 * Throws `ExtractLocalError` (with an API-style code) on failure.
 */
export async function runExtractLocal(options: ExtractLocalOptions): Promise<ExtractLocalSummary> {
  const env = options.env ?? process.env;
  const log = options.log ?? ((line: string) => console.error(line));
  const cwd = options.cwd ?? process.cwd();
  const trimSeconds = Math.min(options.trimSeconds ?? STICKER_SPEC.maxDurationSeconds, STICKER_SPEC.maxDurationSeconds);
  if (!(trimSeconds > 0)) throw new ExtractLocalError("INVALID_REQUEST", "The trim length must be greater than 0");

  const extractor = options.extractor ?? buildExtractorFromEnv(env);
  const binaries = getFfmpegBinaries(env);

  // ---- 1. Extraction ------------------------------------------------------------
  log(`Extracting from ${options.url} ...`);
  let media;
  try {
    media = await extractor.extract(options.url);
  } catch (error) {
    if (error instanceof ExtractionError) {
      throw new ExtractLocalError(error.code, error.message, { cause: error });
    }
    throw new ExtractLocalError(
      "EXTRACTION_FAILED",
      error instanceof Error ? error.message : "The link could not be extracted",
      { cause: error },
    );
  }

  const bytes = media.bytes;
  if (bytes.byteLength === 0) {
    throw new ExtractLocalError("EXTRACTION_FAILED", "The link produced an empty file");
  }
  if (bytes.byteLength > UPLOAD_LIMITS.maxSourceBytes) {
    throw new ExtractLocalError("FILE_TOO_LARGE", "The linked media exceeds the upload size limit");
  }
  // Trust the bytes, not the provider's label.
  const sourceFormat = detectSourceFormat(bytes);
  if (sourceFormat === null) {
    throw new ExtractLocalError(
      "UNSUPPORTED_FORMAT",
      "The downloaded file is not an animation this tool can convert (MP4, WebM, animated GIF or APNG)",
    );
  }
  const sourceInfo = SOURCE_FORMAT_INFO[sourceFormat];
  log(`Downloaded ${sourceInfo.label} via ${media.sourcePlatform} (${formatBytes(bytes.byteLength)})`);

  // ---- 2. Convert in a throwaway local bucket -------------------------------------
  const scratchRoot = await mkdtemp(path.join(os.tmpdir(), "wa-sticker-extract-"));
  try {
    const storage = new LocalObjectStorage({
      rootDir: path.join(scratchRoot, "bucket"),
      signingSecret: "extract-local-ephemeral-secret",
    });
    const conversionId = randomUUID();
    const sourceKey = sourceObjectKey(conversionId, sourceInfo.extension);
    await storage.putObject({
      key: sourceKey,
      body: bytes,
      contentType: media.contentType || sourceInfo.mimeTypes[0] || "application/octet-stream",
      cacheControl: "private, no-store",
    });

    log("Converting to a 512x512 animated WebP (max 500 KB) ...");
    let result;
    try {
      result = await convertToSticker(
        { conversionId, sourceKey, sourceFormat, trimToSeconds: trimSeconds },
        storage,
        {
          ffmpegPath: binaries.ffmpegPath,
          ffprobePath: binaries.ffprobePath,
          tempRootDir: path.join(scratchRoot, "scratch"),
          onEvent: (event) => {
            if (event.type === "attempt") log(describeAttempt(event));
          },
        },
      );
    } catch (error) {
      if (error instanceof WorkerError) {
        throw new ExtractLocalError(error.code, error.message, { cause: error });
      }
      throw error;
    }

    const stickerObject = await storage.getObject(result.stickerKey);
    if (stickerObject === null) {
      throw new ExtractLocalError("INTERNAL_ERROR", "The converted sticker is missing from scratch storage");
    }

    // ---- 3. Save the finished sticker ---------------------------------------------
    const fileName = options.outPath ?? `whatsapp-sticker-${result.stickerId.slice(0, 8)}.webp`;
    const outputPath = path.resolve(cwd, fileName);
    try {
      await mkdir(path.dirname(outputPath), { recursive: true });
      await writeFile(outputPath, stickerObject.body);
    } catch (error) {
      throw new ExtractLocalError(
        "INTERNAL_ERROR",
        `Could not write ${outputPath}: ${error instanceof Error ? error.message : String(error)}`,
        { cause: error },
      );
    }
    log(`Saved ${formatBytes(stickerObject.body.byteLength)} to ${outputPath}`);

    return {
      url: options.url,
      outputPath,
      sourceFormat,
      sourcePlatform: media.sourcePlatform,
      sourceBytes: bytes.byteLength,
      sizeBytes: result.sizeBytes,
      width: result.width,
      height: result.height,
      durationSeconds: result.durationSeconds,
      frameCount: result.frameCount,
      hasAlpha: result.hasAlpha,
      quality: result.quality,
      compressionLevel: result.compressionLevel,
      maxFps: result.maxFps,
      attempts: result.attempts.length,
    };
  } finally {
    await rm(scratchRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => undefined);
  }
}
