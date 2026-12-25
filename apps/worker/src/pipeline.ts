import { mkdir, mkdtemp, readFile, rm, writeFile } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  STICKER_SPEC,
  UPLOAD_LIMITS,
  conversionJobSchema,
  conversionPrefix,
  detectSourceFormat,
  entityIdSchema,
  stickerObjectKey,
  type ObjectStorage,
  type SourceFormat,
} from "@whatsapp-sticker/shared";
import {
  ConversionFailedError,
  ConversionTimeoutError,
  FileTooLargeError,
  InvalidJobError,
  NotAnimatedError,
  SourceNotFoundError,
  SourceTooLongError,
  StickerTooLargeError,
  StorageError,
  UnsupportedFormatError,
  WorkerError,
  mapFfmpegFailure,
} from "./errors";
import { runFfmpeg } from "./ffmpeg";
import { DEFAULT_PROBE_TIMEOUT_MS, probeSourceMedia, type SourceSummary } from "./probe";
import { inspectStickerWebp, parseWebp } from "./webp";

export interface LadderStep {
  /** libwebp `-quality` (0-100). */
  quality: number;
  /** libwebp `-compression_level` (0-6); higher is slower and smaller. */
  compressionLevel: number;
  /** Optional output frame-rate cap; omitted means keep the source rate. */
  maxFps?: number;
}

/**
 * Quality ladder from "looks great" to "fits at any cost". Each rung is a full
 * encode; the first rung whose output satisfies every sticker constraint wins.
 *
 * `compressionLevel` maps to libwebp's `method`: level 6 is several times
 * slower than level 2 for a few percent in size, so it is not used at all.
 * Level 2 keeps the common cases fast; 3 and 4 are reserved for the rungs
 * where squeezing bytes actually matters.
 */
export const DEFAULT_QUALITY_LADDER: readonly LadderStep[] = [
  { quality: 75, compressionLevel: 2 },
  { quality: 62, compressionLevel: 2 },
  { quality: 50, compressionLevel: 2 },
  { quality: 40, compressionLevel: 2, maxFps: 24 },
  { quality: 32, compressionLevel: 3, maxFps: 24 },
  { quality: 26, compressionLevel: 3, maxFps: 20 },
  { quality: 20, compressionLevel: 3, maxFps: 20 },
  { quality: 16, compressionLevel: 3, maxFps: 16 },
  { quality: 12, compressionLevel: 3, maxFps: 14 },
  { quality: 9, compressionLevel: 3, maxFps: 12 },
  { quality: 7, compressionLevel: 4, maxFps: 10 },
  { quality: 5, compressionLevel: 4, maxFps: 8 },
];

export const DEFAULT_ATTEMPT_TIMEOUT_MS = 45_000;
export const DEFAULT_TOTAL_TIMEOUT_MS = 150_000;

/**
 * Size model used to skip rungs after an oversized attempt. Measured against
 * this pipeline's encoder: output size scales roughly with quality^0.5,
 * frame-rate^0.75 (dropped frames make the remaining frames differ more), and
 * ~7% per extra compression level. A rung is only skipped when the model says
 * it would exceed the byte budget by more than 5%. The model runs pessimistic
 * on easy content, and aiming slightly over the limit lands the first full
 * encode close to 500 KB; if it overshoots after all, the next jump corrects
 * it with one more attempt.
 */
const QUALITY_SIZE_EXPONENT = 0.5;
const FPS_SIZE_EXPONENT = 0.75;
const COMPRESSION_SIZE_FACTOR = 0.93;
const RUNG_SELECTION_TARGET_RATIO = 1.05;

export interface OversizeAttemptFacts {
  sizeBytes: number;
  quality: number;
  compressionLevel: number;
  /** Measured output frame rate (frameCount / duration). */
  effectiveFps: number;
}

/** Lower and upper bounds accepted by `validateLadder`. */
export const LADDER_LIMITS = {
  minQuality: 0,
  maxQuality: 100,
  maxCompressionLevel: 6,
  maxFpsCap: 120,
} as const;

/** Predict the output size of `step` from an oversized candidate's measurements. */
export function estimateSizeBytesForStep(facts: OversizeAttemptFacts, step: LadderStep): number {
  const qualityFactor = (step.quality / facts.quality) ** QUALITY_SIZE_EXPONENT;
  const nextFps = step.maxFps === undefined ? facts.effectiveFps : Math.min(facts.effectiveFps, step.maxFps);
  const fpsFactor = Math.min(1, nextFps / facts.effectiveFps) ** FPS_SIZE_EXPONENT;
  const compressionFactor = COMPRESSION_SIZE_FACTOR ** Math.max(0, step.compressionLevel - facts.compressionLevel);
  return facts.sizeBytes * qualityFactor * fpsFactor * compressionFactor;
}

/**
 * Pick the next rung after `currentIndex` produced an oversized file. Returns
 * the first later rung the model expects to fit (skipping rungs that would
 * only waste an encode), the final rung if nothing looks like it fits, or
 * `ladder.length` when the current rung already was the last one.
 */
export function selectNextRungIndex(
  ladder: readonly LadderStep[],
  currentIndex: number,
  facts: OversizeAttemptFacts | null,
  maxBytes: number,
): number {
  const lastIndex = ladder.length - 1;
  if (currentIndex >= lastIndex) return ladder.length;
  if (facts === null) return currentIndex + 1;
  const targetBytes = maxBytes * RUNG_SELECTION_TARGET_RATIO;
  for (let candidateIndex = currentIndex + 1; candidateIndex <= lastIndex; candidateIndex += 1) {
    const candidate = ladder[candidateIndex];
    if (!candidate) continue;
    if (estimateSizeBytesForStep(facts, candidate) <= targetBytes) return candidateIndex;
  }
  return lastIndex;
}

/** Read frame count and duration from an oversized candidate that is still a valid WebP. */
function measureOversizeCandidate(bytes: Uint8Array): { frameCount: number; durationSeconds: number; effectiveFps: number } | null {
  try {
    const info = parseWebp(bytes);
    if (!info.isAnimated || info.frameCount < 1 || info.animationDurationMs <= 0) return null;
    const durationSeconds = info.animationDurationMs / 1000;
    const effectiveFps = info.frameCount / durationSeconds;
    if (!Number.isFinite(effectiveFps) || effectiveFps <= 0) return null;
    return { frameCount: info.frameCount, durationSeconds, effectiveFps };
  } catch {
    return null;
  }
}

/**
 * Extension given to the scratch copy of the source. APNG is stored as `.png`
 * so FFmpeg probes it as PNG and discovers the `acTL` chunk by content.
 */
const SCRATCH_SOURCE_EXTENSIONS: Record<SourceFormat, string> = {
  mp4: "mp4",
  webm: "webm",
  gif: "gif",
  apng: "png",
};

const SCRATCH_PREFIX = "wa-sticker-";
const WEBM_DECODER_OVERRIDES: Record<string, string> = {
  vp9: "libvpx-vp9",
  vp8: "libvpx",
};

/** Upper bound for any single FFmpeg allocation (256 MiB). */
const FFMPEG_MAX_ALLOC_BYTES = 256 * 1024 * 1024;

export interface ConversionAttemptSummary {
  attempt: number;
  quality: number;
  compressionLevel: number;
  maxFps: number | null;
  sizeBytes: number | null;
  durationSeconds: number | null;
  frameCount: number | null;
  fits: boolean;
}

export type ConversionEvent =
  | { type: "stage"; conversionId: string; stage: "load" | "probe" | "encode" | "upload" }
  | { type: "probed"; conversionId: string; source: SourceSummary }
  | {
      type: "attempt";
      conversionId: string;
      attempt: number;
      quality: number;
      compressionLevel: number;
      maxFps: number | null;
      sizeBytes: number | null;
      durationSeconds: number | null;
      frameCount: number | null;
      fits: boolean;
      elapsedMs: number;
    }
  | {
      type: "completed";
      conversionId: string;
      stickerId: string;
      stickerKey: string;
      sizeBytes: number;
      attempts: number;
    };

export interface ConversionPipelineOptions {
  ffmpegPath: string;
  ffprobePath: string;
  /** Defaults to the conversion id so the sticker key is stable across retries. */
  stickerId?: string;
  probeTimeoutMs?: number;
  attemptTimeoutMs?: number;
  totalTimeoutMs?: number;
  /** Override the quality ladder (tests, experiments). */
  ladder?: readonly LadderStep[];
  /** Override the 500 KB sticker limit (tests only). */
  maxBytes?: number;
  signal?: AbortSignal;
  now?: () => Date;
  onEvent?: (event: ConversionEvent) => void;
  /** Parent directory for scratch files; defaults to the OS temp directory. */
  tempRootDir?: string;
}

export interface ConversionResult {
  conversionId: string;
  stickerId: string;
  stickerKey: string;
  sizeBytes: number;
  width: number;
  height: number;
  durationSeconds: number;
  frameCount: number;
  hasAlpha: boolean;
  quality: number;
  compressionLevel: number;
  maxFps: number | null;
  attempts: ConversionAttemptSummary[];
  source: SourceSummary;
  createdAt: string;
}

function buildVideoFilter(source: SourceSummary, encodeWithAlpha: boolean, maxFps: number | null): string {
  const filters: string[] = [];
  if (maxFps !== null && (source.fps === undefined || source.fps > maxFps)) {
    filters.push(`fps=${Number(maxFps.toFixed(3))}`);
  }
  filters.push(
    `scale=${STICKER_SPEC.width}:${STICKER_SPEC.height}:force_original_aspect_ratio=increase:force_divisible_by=2:flags=lanczos`,
  );
  filters.push(`crop=${STICKER_SPEC.width}:${STICKER_SPEC.height}`);
  filters.push(`format=${encodeWithAlpha ? "yuva420p" : "yuv420p"}`);
  return filters.join(",");
}

interface EncodeArgsInput {
  sourcePath: string;
  outputPath: string;
  format: SourceFormat;
  codec: string;
  streamIndex: number;
  trimSeconds: number;
  videoFilter: string;
  step: LadderStep;
}

export function buildEncodeArgs(input: EncodeArgsInput): string[] {
  const args: string[] = [
    "-hide_banner",
    "-nostdin",
    "-y",
    "-v",
    "error",
    "-protocol_whitelist",
    "file",
    "-max_alloc",
    String(FFMPEG_MAX_ALLOC_BYTES),
  ];

  // FFmpeg's native VP8/VP9 decoders discard WebM alpha; external libvpx
  // decoders keep it. FFV1/h264 etc. are rejected during probing for WebM.
  if (input.format === "webm") {
    const decoder = WEBM_DECODER_OVERRIDES[input.codec];
    if (decoder) args.push("-c:v", decoder);
  }

  args.push(
    "-i",
    input.sourcePath,
    "-t",
    input.trimSeconds.toFixed(3),
    "-map",
    `0:${input.streamIndex}`,
    "-an",
    "-sn",
    "-dn",
    "-map_metadata",
    "-1",
    "-map_chapters",
    "-1",
    "-vf",
    input.videoFilter,
    "-c:v",
    "libwebp_anim",
    "-lossless",
    "0",
    "-quality",
    String(input.step.quality),
    "-compression_level",
    String(input.step.compressionLevel),
    "-loop",
    "0",
    "-f",
    "webp",
    input.outputPath,
  );
  return args;
}

function validateLadder(ladder: readonly LadderStep[]): void {
  if (ladder.length === 0) {
    throw new ConversionFailedError("No encoding profiles are configured for the conversion");
  }
  for (const step of ladder) {
    if (
      !Number.isInteger(step.quality) ||
      step.quality < LADDER_LIMITS.minQuality ||
      step.quality > LADDER_LIMITS.maxQuality
    ) {
      throw new ConversionFailedError("An encoding profile has an invalid quality value");
    }
    if (
      !Number.isInteger(step.compressionLevel) ||
      step.compressionLevel < 0 ||
      step.compressionLevel > LADDER_LIMITS.maxCompressionLevel
    ) {
      throw new ConversionFailedError("An encoding profile has an invalid compression level");
    }
    if (
      step.maxFps !== undefined &&
      (!Number.isFinite(step.maxFps) || step.maxFps <= 0 || step.maxFps > LADDER_LIMITS.maxFpsCap)
    ) {
      throw new ConversionFailedError("An encoding profile has an invalid frame rate cap");
    }
  }
}

function retryableAbortError(message: string): ConversionFailedError {
  return new ConversionFailedError(message, { retryable: true });
}

async function safeRemove(targetPath: string): Promise<void> {
  try {
    await rm(targetPath, { force: true });
  } catch {
    // Scratch files are removed with the temp directory in the outer finally.
  }
}

/**
 * Convert one stored source animation into a WhatsApp-ready animated WebP.
 *
 * The job payload is validated at runtime, the source is classified from its
 * bytes, probed with FFprobe, trimmed and center-cropped to 512x512, then
 * encoded through the quality ladder until a candidate passes structural
 * inspection and fits under the 500 KB limit. Only that candidate is uploaded
 * to `stickers/<stickerId>/sticker.webp`.
 */
export async function convertToSticker(
  job: unknown,
  storage: ObjectStorage,
  options: ConversionPipelineOptions,
): Promise<ConversionResult> {
  const parsedJob = conversionJobSchema.safeParse(job);
  if (!parsedJob.success) {
    throw new InvalidJobError("The conversion job payload is invalid", {
      details: {
        issues: parsedJob.error.issues.map((issue) => ({
          path: issue.path.join("."),
          message: issue.message,
        })),
      },
    });
  }
  const validJob = parsedJob.data;
  if (!validJob.sourceKey.startsWith(conversionPrefix(validJob.conversionId))) {
    throw new InvalidJobError("The source object key does not belong to this conversion");
  }

  let stickerId = validJob.conversionId;
  if (options.stickerId !== undefined) {
    if (!entityIdSchema.safeParse(options.stickerId).success) {
      throw new InvalidJobError("The sticker id override is not a valid identifier");
    }
    stickerId = options.stickerId;
  }
  const stickerKey = stickerObjectKey(stickerId);

  const ladder = options.ladder ?? DEFAULT_QUALITY_LADDER;
  validateLadder(ladder);

  const maxBytes = options.maxBytes ?? STICKER_SPEC.maxBytes;
  if (!Number.isInteger(maxBytes) || maxBytes <= 0) {
    throw new ConversionFailedError("The sticker size limit configuration is invalid");
  }
  const probeTimeoutMs = Math.max(1, options.probeTimeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS);
  const attemptTimeoutMs = Math.max(1, options.attemptTimeoutMs ?? DEFAULT_ATTEMPT_TIMEOUT_MS);
  const totalTimeoutMs = Math.max(1, options.totalTimeoutMs ?? DEFAULT_TOTAL_TIMEOUT_MS);
  const clock = options.now ?? (() => new Date());
  const { conversionId, sourceFormat } = validJob;
  const emit = (event: ConversionEvent): void => {
    options.onEvent?.(event);
  };

  const deadlineMs = Date.now() + totalTimeoutMs;
  const remainingMs = (): number => deadlineMs - Date.now();
  const ensureNotAborted = (): void => {
    if (options.signal?.aborted) throw retryableAbortError("The conversion was aborted");
  };

  ensureNotAborted();

  // ---- Load the source object -------------------------------------------------
  emit({ type: "stage", conversionId, stage: "load" });
  let sourceObject;
  try {
    sourceObject = await storage.getObject(validJob.sourceKey);
  } catch (error) {
    throw new StorageError("Could not read the source media from storage", { cause: error, retryable: true });
  }
  if (sourceObject === null) {
    throw new SourceNotFoundError("The source media no longer exists");
  }
  const sourceBytes = sourceObject.body;
  if (sourceBytes.byteLength === 0) {
    throw new UnsupportedFormatError("The source file is empty");
  }
  if (sourceBytes.byteLength > UPLOAD_LIMITS.maxSourceBytes) {
    throw new FileTooLargeError("The source file exceeds the upload size limit", {
      details: {
        sizeBytes: sourceBytes.byteLength,
        maxBytes: UPLOAD_LIMITS.maxSourceBytes,
      },
    });
  }
  const detectedFormat = detectSourceFormat(sourceBytes);
  if (detectedFormat === null) {
    throw new UnsupportedFormatError("The source file is not a supported animated image or video");
  }
  if (detectedFormat !== sourceFormat) {
    throw new UnsupportedFormatError("The source file content does not match its declared format", {
      details: { declared: sourceFormat, detected: detectedFormat },
    });
  }

  // ---- Scratch directory ------------------------------------------------------
  const tempRoot = options.tempRootDir ?? os.tmpdir();
  let workDir: string;
  try {
    await mkdir(tempRoot, { recursive: true });
    workDir = await mkdtemp(path.join(tempRoot, SCRATCH_PREFIX));
  } catch (error) {
    throw new ConversionFailedError("Could not prepare a scratch directory for the conversion", {
      cause: error,
      retryable: true,
    });
  }

  const attempts: ConversionAttemptSummary[] = [];

  try {
    const sourcePath = path.join(workDir, `source.${SCRATCH_SOURCE_EXTENSIONS[sourceFormat]}`);
    try {
      await writeFile(sourcePath, sourceBytes);
    } catch (error) {
      throw new ConversionFailedError("Could not stage the source media for conversion", {
        cause: error,
        retryable: true,
      });
    }

    // ---- Probe ------------------------------------------------------------------
    ensureNotAborted();
    emit({ type: "stage", conversionId, stage: "probe" });
    const probeBudgetMs = remainingMs();
    if (probeBudgetMs <= 0) {
      throw new ConversionTimeoutError("The conversion exceeded its total time budget before probing", {
        details: { totalTimeoutMs },
      });
    }
    const source = await probeSourceMedia({
      ffprobePath: options.ffprobePath,
      filePath: sourcePath,
      format: sourceFormat,
      timeoutMs: Math.min(probeTimeoutMs, probeBudgetMs),
      signal: options.signal,
    });
    emit({ type: "probed", conversionId, source });

    if (source.durationSeconds > UPLOAD_LIMITS.maxSourceDurationSeconds) {
      throw new SourceTooLongError("The source video is longer than the supported maximum", {
        details: {
          durationSeconds: Math.round(source.durationSeconds * 1000) / 1000,
          maxDurationSeconds: UPLOAD_LIMITS.maxSourceDurationSeconds,
        },
      });
    }

    const alphaRequired = source.alphaRequired;
    const encodeWithAlpha = source.encodeWithAlpha;
    const trimSeconds = Math.min(validJob.trimToSeconds, STICKER_SPEC.maxDurationSeconds, source.durationSeconds);
    if (!(trimSeconds > 0)) {
      throw new UnsupportedFormatError("The source has no usable duration to convert");
    }

    // ---- Encode ladder ------------------------------------------------------------
    emit({ type: "stage", conversionId, stage: "encode" });

    let rungIndex = 0;
    while (rungIndex < ladder.length) {
      ensureNotAborted();
      const step = ladder[rungIndex];
      if (!step) break;
      const attemptNumber = attempts.length + 1;
      const maxFps = step.maxFps ?? null;
      const attemptStartedAt = Date.now();
      const budgetBeforeAttemptMs = remainingMs();
      if (budgetBeforeAttemptMs <= 0) {
        throw new ConversionTimeoutError("The conversion exceeded its total time budget", {
          details: { totalTimeoutMs, attempts },
        });
      }

      const outputPath = path.join(workDir, `sticker-${attemptNumber}.webp`);
      const args = buildEncodeArgs({
        sourcePath,
        outputPath,
        format: sourceFormat,
        codec: source.codec,
        streamIndex: source.streamIndex,
        trimSeconds,
        videoFilter: buildVideoFilter(source, encodeWithAlpha, maxFps),
        step,
      });

      let processResult;
      try {
        processResult = await runFfmpeg(options.ffmpegPath, args, {
          timeoutMs: Math.min(attemptTimeoutMs, budgetBeforeAttemptMs),
          signal: options.signal,
        });
      } catch (error) {
        if (error instanceof WorkerError) throw error;
        throw new ConversionFailedError("FFmpeg could not be started", { cause: error });
      }

      if (processResult.aborted) throw retryableAbortError("The conversion was aborted");
      if (processResult.timedOut) {
        throw new ConversionTimeoutError("Timed out while encoding the sticker", {
          details: {
            stage: "convert",
            attempt: attemptNumber,
            quality: step.quality,
            compressionLevel: step.compressionLevel,
            timeoutMs: Math.min(attemptTimeoutMs, budgetBeforeAttemptMs),
          },
        });
      }
      if (processResult.exitCode !== 0) {
        throw mapFfmpegFailure(processResult.stderr, { stage: "convert", exitCode: processResult.exitCode });
      }

      let outputBytes: Uint8Array;
      try {
        outputBytes = new Uint8Array(await readFile(outputPath));
      } catch (error) {
        throw new ConversionFailedError("FFmpeg finished without producing a sticker file", {
          cause: error,
          details: { attempt: attemptNumber },
        });
      }

      const inspection = inspectStickerWebp(outputBytes, { alphaRequired, maxBytes });

      if (!inspection.ok) {
        if (inspection.code === "STICKER_TOO_LARGE") {
          // The candidate is still a parseable WebP: measure it and let the size
          // model jump straight to the first later rung that should fit.
          const measured = measureOversizeCandidate(outputBytes);
          const summary: ConversionAttemptSummary = {
            attempt: attemptNumber,
            quality: step.quality,
            compressionLevel: step.compressionLevel,
            maxFps,
            sizeBytes: outputBytes.byteLength,
            durationSeconds: measured?.durationSeconds ?? null,
            frameCount: measured?.frameCount ?? null,
            fits: false,
          };
          attempts.push(summary);
          emit({
            type: "attempt",
            conversionId,
            ...summary,
            elapsedMs: Date.now() - attemptStartedAt,
          });
          await safeRemove(outputPath);
          const facts: OversizeAttemptFacts | null =
            measured === null
              ? null
              : {
                  sizeBytes: outputBytes.byteLength,
                  quality: step.quality,
                  compressionLevel: step.compressionLevel,
                  effectiveFps: measured.effectiveFps,
                };
          rungIndex = selectNextRungIndex(ladder, rungIndex, facts, maxBytes);
          continue;
        }
        if (inspection.code === "NOT_ANIMATED") {
          throw new NotAnimatedError("The source produced a single-frame image instead of an animation", {
            details: inspection.details,
          });
        }
        throw new ConversionFailedError(inspection.message, { details: inspection.details });
      }

      // ---- Upload the first candidate that passes every check ---------------------
      emit({ type: "stage", conversionId, stage: "upload" });
      const { info, durationSeconds } = inspection;
      const hasAlpha = info.alphaFlag && info.hasAlphChunk;
      try {
        await storage.putObject({
          key: stickerKey,
          body: outputBytes,
          contentType: STICKER_SPEC.contentType,
          cacheControl: "private, max-age=31536000, immutable",
          metadata: {
            conversionId,
            stickerId,
            width: String(STICKER_SPEC.width),
            height: String(STICKER_SPEC.height),
            durationSeconds: durationSeconds.toFixed(3),
            frameCount: String(info.frameCount),
            hasAlpha: String(hasAlpha),
          },
        });
      } catch (error) {
        throw new StorageError("Could not store the converted sticker", { cause: error, retryable: true });
      }

      const summary: ConversionAttemptSummary = {
        attempt: attemptNumber,
        quality: step.quality,
        compressionLevel: step.compressionLevel,
        maxFps,
        sizeBytes: outputBytes.byteLength,
        durationSeconds,
        frameCount: info.frameCount,
        fits: true,
      };
      attempts.push(summary);
      emit({
        type: "attempt",
        conversionId,
        ...summary,
        elapsedMs: Date.now() - attemptStartedAt,
      });
      emit({
        type: "completed",
        conversionId,
        stickerId,
        stickerKey,
        sizeBytes: outputBytes.byteLength,
        attempts: attemptNumber,
      });

      return {
        conversionId,
        stickerId,
        stickerKey,
        sizeBytes: outputBytes.byteLength,
        width: info.width ?? STICKER_SPEC.width,
        height: info.height ?? STICKER_SPEC.height,
        durationSeconds,
        frameCount: info.frameCount,
        hasAlpha,
        quality: step.quality,
        compressionLevel: step.compressionLevel,
        maxFps,
        attempts,
        source,
        createdAt: clock().toISOString(),
      };
    }

    const smallest = attempts.reduce<number | null>(
      (minimum, attempt) =>
        attempt.sizeBytes !== null && (minimum === null || attempt.sizeBytes < minimum)
          ? attempt.sizeBytes
          : minimum,
      null,
    );
    throw new StickerTooLargeError("The sticker could not be compressed below the size limit", {
      details: { maxBytes, smallestSizeBytes: smallest, attempts },
    });
  } finally {
    await rm(workDir, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 }).catch(() => {
      // Best-effort cleanup; the directory lives under the OS temp root.
    });
  }
}
