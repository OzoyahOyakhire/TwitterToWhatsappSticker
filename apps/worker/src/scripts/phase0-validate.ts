/**
 * Phase 0 validation: prove the conversion pipeline end-to-end against real
 * FFmpeg output before any API, database or queue code depends on it.
 *
 * Fixtures are generated from FFmpeg lavfi sources into a temp directory,
 * converted through `convertToSticker` with the local object-storage stand-in,
 * and then verified independently by re-reading the stored WebP container.
 *
 * Run with: `pnpm phase0:validate` (or `pnpm phase0` to also run unit tests).
 */
import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readdir, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import {
  LocalObjectStorage,
  SOURCE_FORMAT_INFO,
  STICKER_SPEC,
  UPLOAD_LIMITS,
  sourceObjectKey,
  stickerObjectKey,
  type ApiErrorCode,
  type ConversionJob,
  type SourceFormat,
} from "@whatsapp-sticker/shared";
import { getFfmpegBinaries } from "../binaries";
import { WorkerError } from "../errors";
import { runFfmpeg } from "../ffmpeg";
import {
  convertToSticker,
  type ConversionPipelineOptions,
  type ConversionResult,
} from "../pipeline";
import { MAX_DURATION_TOLERANCE_SECONDS, parseWebp } from "../webp";

function assert(condition: unknown, message: string): asserts condition {
  if (!condition) throw new Error(message);
}

function formatBytes(size: number): string {
  return `${size.toLocaleString("en-US")} B`;
}

const ALPHA_BAR =
  "color=c=black@0.0:s=320x320:r=15:d=2,format=rgba,geq=r='120':g='200':b='255':a='if(lt(mod(X+N*20,320),120),255,0)'";
const GIF_PATTERN =
  "color=c=black:s=320x320:r=12:d=2,format=rgb24,geq=r='mod(X+N*8,256)':g='mod(Y+N*4,256)':b='128'";

const FIXTURES: ReadonlyArray<{ name: string; args: string[] }> = [
  {
    name: "opaque.mp4",
    args: [
      "-f", "lavfi", "-i", "testsrc2=size=720x1280:rate=30:duration=4",
      "-f", "lavfi", "-i", "sine=frequency=440:duration=4",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "24",
      "-c:a", "aac", "-b:a", "96k", "-shortest", "-movflags", "+faststart",
    ],
  },
  {
    name: "alpha-apng.png",
    args: ["-f", "lavfi", "-i", ALPHA_BAR, "-c:v", "apng", "-plays", "0", "-f", "apng"],
  },
  {
    name: "alpha-vp8.webm",
    args: [
      "-f", "lavfi", "-i", ALPHA_BAR, "-c:v", "libvpx", "-pix_fmt", "yuva420p",
      "-auto-alt-ref", "0", "-b:v", "0", "-crf", "32", "-an",
    ],
  },
  {
    name: "alpha-vp9.webm",
    args: [
      "-f", "lavfi", "-i", ALPHA_BAR, "-c:v", "libvpx-vp9", "-pix_fmt", "yuva420p",
      "-auto-alt-ref", "0", "-b:v", "0", "-crf", "32", "-an",
    ],
  },
  {
    name: "animated.gif",
    args: ["-f", "lavfi", "-i", GIF_PATTERN, "-c:v", "gif"],
  },
  {
    // FFmpeg's GIF encoder only keeps real transparency through palette
    // quantization, so build the transparent fixture via palettegen/paletteuse.
    name: "transparent.gif",
    args: [
      "-f", "lavfi", "-i", ALPHA_BAR,
      "-filter_complex", "split[a][b];[a]palettegen=reserve_transparent=1[p];[b][p]paletteuse=alpha_threshold=128",
      "-c:v", "gif", "-loop", "0",
    ],
  },
  {
    name: "stress-14s.mp4",
    args: [
      "-f", "lavfi", "-i", "testsrc2=size=1280x720:rate=30:duration=14",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "veryfast", "-crf", "26",
    ],
  },
  {
    name: "long-200s.mp4",
    args: [
      "-f", "lavfi", "-i", "testsrc2=size=64x64:rate=1:duration=200",
      "-c:v", "libx264", "-pix_fmt", "yuv420p", "-preset", "ultrafast", "-crf", "40",
    ],
  },
  {
    name: "static.gif",
    args: ["-f", "lavfi", "-i", "color=c=red:s=64x64", "-frames:v", "1", "-c:v", "gif"],
  },
  {
    name: "static.png",
    args: ["-f", "lavfi", "-i", "color=c=red:s=64x64", "-frames:v", "1"],
  },
  {
    name: "audio-only.mp4",
    args: ["-f", "lavfi", "-i", "sine=frequency=440:duration=1", "-c:a", "aac"],
  },
];

interface CheckRecord {
  name: string;
  ok: boolean;
  detail: string;
}

async function main(): Promise<void> {
  const { ffmpegPath, ffprobePath } = getFfmpegBinaries();
  const workRoot = await mkdtemp(path.join(os.tmpdir(), "wa-sticker-phase0-"));
  const fixturesDir = path.join(workRoot, "fixtures");
  const storageDir = path.join(workRoot, "storage");
  const scratchDir = path.join(workRoot, "scratch");
  await mkdir(fixturesDir, { recursive: true });
  await mkdir(scratchDir, { recursive: true });

  console.log("WhatsApp sticker worker - Phase 0 validation");
  console.log(`  ffmpeg : ${ffmpegPath}`);
  console.log(`  ffprobe: ${ffprobePath}`);
  console.log(`  workdir: ${workRoot}`);
  console.log("");

  // ---- Generate fixtures ------------------------------------------------------
  const fixtureStartedAt = Date.now();
  for (const fixture of FIXTURES) {
    const outputPath = path.join(fixturesDir, fixture.name);
    const result = await runFfmpeg(
      ffmpegPath,
      ["-hide_banner", "-nostdin", "-y", "-v", "error", ...fixture.args, outputPath],
      { timeoutMs: 180_000 },
    );
    if (result.exitCode !== 0) {
      throw new Error(`Fixture ${fixture.name} failed to generate: ${result.stderr.slice(-600)}`);
    }
  }
  console.log(`Generated ${FIXTURES.length} fixtures in ${Date.now() - fixtureStartedAt} ms`);
  console.log("");

  const storage = new LocalObjectStorage({ rootDir: storageDir, signingSecret: "phase0-validation-secret" });
  const pipelineOptions: ConversionPipelineOptions = {
    ffmpegPath,
    ffprobePath,
    tempRootDir: scratchDir,
    probeTimeoutMs: 30_000,
    attemptTimeoutMs: 60_000,
    totalTimeoutMs: 240_000,
  };

  const results: CheckRecord[] = [];
  const expectedStickerKeys = new Set<string>();

  async function check(name: string, fn: () => Promise<string>): Promise<void> {
    const startedAt = Date.now();
    try {
      const detail = await fn();
      results.push({ name, ok: true, detail });
      console.log(`[PASS] ${name} - ${detail} (${Date.now() - startedAt} ms)`);
    } catch (error) {
      const message = error instanceof Error ? error.message : String(error);
      results.push({ name, ok: false, detail: message });
      console.log(`[FAIL] ${name} - ${message}`);
    }
  }

  async function storeBytes(
    bytes: Uint8Array,
    format: SourceFormat,
    extension = SOURCE_FORMAT_INFO[format].extension,
  ): Promise<ConversionJob> {
    const conversionId = randomUUID();
    const sourceKey = sourceObjectKey(conversionId, extension);
    const contentType = SOURCE_FORMAT_INFO[format].mimeTypes[0] ?? "application/octet-stream";
    await storage.putObject({ key: sourceKey, body: bytes, contentType });
    return { conversionId, sourceKey, sourceFormat: format, trimToSeconds: 10 };
  }

  async function storeFixture(
    fileName: string,
    format: SourceFormat,
    extension = SOURCE_FORMAT_INFO[format].extension,
  ): Promise<ConversionJob> {
    const bytes = new Uint8Array(await readFile(path.join(fixturesDir, fileName)));
    return storeBytes(bytes, format, extension);
  }

  function unstoredJob(format: SourceFormat): ConversionJob {
    const conversionId = randomUUID();
    return {
      conversionId,
      sourceKey: sourceObjectKey(conversionId, SOURCE_FORMAT_INFO[format].extension),
      sourceFormat: format,
      trimToSeconds: 10,
    };
  }

  async function expectFailure(
    job: unknown,
    expectedCode: ApiErrorCode,
    options: Partial<ConversionPipelineOptions> = {},
  ): Promise<WorkerError> {
    try {
      await convertToSticker(job, storage, { ...pipelineOptions, ...options });
    } catch (error) {
      assert(
        error instanceof WorkerError,
        `expected WorkerError(${expectedCode}), got ${error instanceof Error ? error.message : String(error)}`,
      );
      assert(
        error.code === expectedCode,
        `expected ${expectedCode}, got ${error.code}: ${error.message}`,
      );
      return error;
    }
    throw new Error(`expected ${expectedCode}, but the conversion reported success`);
  }

  /**
   * Convert, then independently verify the stored object against the sticker
   * contract (the pipeline already checks; this re-reads from storage).
   */
  async function expectSuccess(
    job: ConversionJob,
    expectation: { alphaRequired: boolean; minDuration: number; maxDuration: number },
    options: Partial<ConversionPipelineOptions> = {},
  ): Promise<string> {
    const result: ConversionResult = await convertToSticker(job, storage, { ...pipelineOptions, ...options });

    assert(
      result.width === STICKER_SPEC.width && result.height === STICKER_SPEC.height,
      `result dimensions ${result.width}x${result.height}`,
    );
    assert(
      result.stickerKey === stickerObjectKey(result.conversionId),
      `sticker key ${result.stickerKey} is not the deterministic key`,
    );
    assert(
      result.sizeBytes <= STICKER_SPEC.maxBytes,
      `result size ${formatBytes(result.sizeBytes)} exceeds ${formatBytes(STICKER_SPEC.maxBytes)}`,
    );
    assert(result.frameCount >= 2, `frame count ${result.frameCount} is below 2`);
    assert(result.attempts.length >= 1, "no attempts recorded");
    assert(result.attempts[result.attempts.length - 1]?.fits === true, "last attempt is not marked as fitting");

    const head = await storage.headObject(result.stickerKey);
    assert(head !== null, "stored sticker is missing");
    assert(head.contentType === STICKER_SPEC.contentType, `content type is ${head.contentType}`);
    assert(head.size === result.sizeBytes, `stored size ${head.size} differs from result size ${result.sizeBytes}`);

    const stored = await storage.getObject(result.stickerKey);
    assert(stored !== null, "stored sticker bytes are missing");
    const info = parseWebp(stored.body);
    assert(info.isAnimated, "stored WebP is not animated");
    assert(info.width === 512 && info.height === 512, `stored WebP is ${info.width}x${info.height}`);
    assert(info.frameCount === result.frameCount, `stored frame count ${info.frameCount} != ${result.frameCount}`);
    assert(info.loopCount === 0, `loop count ${info.loopCount} is not infinite`);
    assert(info.animationDurationMs === Math.round(result.durationSeconds * 1000), "duration mismatch between result and stored WebP");
    assert(stored.body.byteLength <= STICKER_SPEC.maxBytes, "stored bytes exceed the limit");

    const durationSeconds = info.animationDurationMs / 1000;
    assert(
      durationSeconds >= expectation.minDuration &&
        durationSeconds <= expectation.maxDuration + MAX_DURATION_TOLERANCE_SECONDS,
      `duration ${durationSeconds}s outside [${expectation.minDuration}, ${expectation.maxDuration}]`,
    );
    if (expectation.alphaRequired) {
      assert(
        info.alphaFlag && info.hasAlphChunk,
        `transparency was lost (alphaFlag=${info.alphaFlag}, hasAlphChunk=${info.hasAlphChunk})`,
      );
    }
    expectedStickerKeys.add(result.stickerKey);

    const ladderTrail = result.attempts
      .map(
        (attempt) =>
          `#${attempt.attempt} q${attempt.quality}/c${attempt.compressionLevel}${
            attempt.maxFps !== null ? `/fps${attempt.maxFps}` : ""
          }=${attempt.sizeBytes !== null ? formatBytes(attempt.sizeBytes) : "?"}`,
      )
      .join(" -> ");
    return `${result.width}x${result.height}, ${formatBytes(result.sizeBytes)}, ${durationSeconds.toFixed(3)} s, ${
      info.frameCount
    } frames, alpha=${info.alphaFlag && info.hasAlphChunk}, key=${result.stickerKey} [${ladderTrail}]`;
  }

  // ---- Happy paths --------------------------------------------------------------

  await check("opaque MP4 (720x1280, 30 fps, 4 s, H.264 + AAC)", async () => {
    const job = await storeFixture("opaque.mp4", "mp4");
    return expectSuccess(job, { alphaRequired: false, minDuration: 3.9, maxDuration: 4.1 });
  });

  await check("transparent APNG (320x320, 15 fps, 2 s)", async () => {
    const job = await storeFixture("alpha-apng.png", "apng");
    return expectSuccess(job, { alphaRequired: true, minDuration: 1.9, maxDuration: 2.1 });
  });

  await check("transparent VP8 WebM (alpha_mode=1, 2 s)", async () => {
    const job = await storeFixture("alpha-vp8.webm", "webm");
    return expectSuccess(job, { alphaRequired: true, minDuration: 1.9, maxDuration: 2.1 });
  });

  await check("transparent VP9 WebM (alpha_mode=1, 2 s)", async () => {
    const job = await storeFixture("alpha-vp9.webm", "webm");
    return expectSuccess(job, { alphaRequired: true, minDuration: 1.9, maxDuration: 2.1 });
  });

  await check("opaque animated GIF (320x320, 12 fps, 2 s)", async () => {
    // Fully opaque GIFs decode to BGRA but carry no transparent pixels; libwebp
    // correctly emits an alpha-free sticker, so alpha must not be required here.
    const job = await storeFixture("animated.gif", "gif");
    return expectSuccess(job, { alphaRequired: false, minDuration: 1.9, maxDuration: 2.1 });
  });

  await check("transparent GIF (palette transparency, 15 fps, 2 s) keeps alpha", async () => {
    const job = await storeFixture("transparent.gif", "gif");
    return expectSuccess(job, { alphaRequired: true, minDuration: 1.9, maxDuration: 2.1 });
  });

  await check("14 s high-resolution stress input is trimmed to 10 s and fits 500 KB", async () => {
    const job = await storeFixture("stress-14s.mp4", "mp4");
    return expectSuccess(job, { alphaRequired: false, minDuration: 9.5, maxDuration: 10 });
  });

  await check("explicit stickerId override is honoured", async () => {
    const job = await storeFixture("animated.gif", "gif");
    const overrideId = randomUUID();
    const result = await convertToSticker(job, storage, { ...pipelineOptions, stickerId: overrideId });
    assert(result.stickerId === overrideId, "result.stickerId does not match the override");
    assert(result.stickerKey === stickerObjectKey(overrideId), "sticker key does not use the override");
    const head = await storage.headObject(stickerObjectKey(overrideId));
    assert(head !== null, "override sticker object was not stored");
    expectedStickerKeys.add(result.stickerKey);
    return `stored ${stickerObjectKey(overrideId)} (${formatBytes(result.sizeBytes)})`;
  });

  // ---- Error mapping ------------------------------------------------------------

  await check("static GIF is rejected as NOT_ANIMATED", async () => {
    const job = await storeFixture("static.gif", "gif");
    const error = await expectFailure(job, "NOT_ANIMATED");
    return `${error.code}: ${error.message}`;
  });

  await check("static PNG is rejected as UNSUPPORTED_FORMAT", async () => {
    const job = await storeFixture("static.png", "apng");
    const error = await expectFailure(job, "UNSUPPORTED_FORMAT");
    return `${error.code}: ${error.message}`;
  });

  await check("audio-only MP4 is rejected as UNSUPPORTED_FORMAT", async () => {
    const job = await storeFixture("audio-only.mp4", "mp4");
    const error = await expectFailure(job, "UNSUPPORTED_FORMAT");
    return `${error.code}: ${error.message}`;
  });

  await check("plain text named .mp4 is rejected as UNSUPPORTED_FORMAT", async () => {
    const job = await storeBytes(new TextEncoder().encode("this is not a media file"), "mp4");
    const error = await expectFailure(job, "UNSUPPORTED_FORMAT");
    return `${error.code}: ${error.message}`;
  });

  await check("corrupt MP4 container (valid ftyp, no media) is rejected as UNSUPPORTED_FORMAT", async () => {
    const stub = new Uint8Array(96);
    stub.set(
      [
        0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 0x00, 0x00, 0x02, 0x00,
        0x69, 0x73, 0x6f, 0x6d, 0x6d, 0x70, 0x34, 0x31,
      ],
      0,
    );
    const job = await storeBytes(stub, "mp4");
    const error = await expectFailure(job, "UNSUPPORTED_FORMAT");
    return `${error.code}: ${error.message}`;
  });

  await check("missing source object is rejected as NOT_FOUND", async () => {
    const error = await expectFailure(unstoredJob("mp4"), "NOT_FOUND");
    return `${error.code}: ${error.message}`;
  });

  await check("declared format mismatch (GIF bytes declared as MP4) is rejected as UNSUPPORTED_FORMAT", async () => {
    const gifBytes = new Uint8Array(await readFile(path.join(fixturesDir, "animated.gif")));
    const job = await storeBytes(gifBytes, "mp4");
    const error = await expectFailure(job, "UNSUPPORTED_FORMAT");
    return `${error.code}: ${error.message}`;
  });

  await check("upload larger than 25 MiB is rejected as FILE_TOO_LARGE", async () => {
    const oversize = new Uint8Array(UPLOAD_LIMITS.maxSourceBytes + 1);
    const job = await storeBytes(oversize, "mp4");
    const error = await expectFailure(job, "FILE_TOO_LARGE");
    return `${error.code}: ${error.message}`;
  });

  await check("source longer than 180 s is rejected as SOURCE_TOO_LONG", async () => {
    const job = await storeFixture("long-200s.mp4", "mp4");
    const error = await expectFailure(job, "SOURCE_TOO_LONG");
    return `${error.code}: ${error.message}`;
  });

  await check("malformed job payload is rejected as INVALID_REQUEST", async () => {
    const validJob = unstoredJob("mp4");
    const error = await expectFailure({ ...validJob, conversionId: "not-a-uuid" }, "INVALID_REQUEST");
    return `${error.code}: ${error.message}`;
  });

  await check("invalid stickerId override is rejected as INVALID_REQUEST", async () => {
    const job = await storeFixture("static.gif", "gif");
    const error = await expectFailure(job, "INVALID_REQUEST", { stickerId: "not-a-uuid" });
    return `${error.code}: ${error.message}`;
  });

  await check("a source key from another conversion is rejected as INVALID_REQUEST", async () => {
    const job = await storeFixture("animated.gif", "gif");
    const foreignKey = sourceObjectKey(randomUUID(), "gif");
    const error = await expectFailure({ ...job, sourceKey: foreignKey }, "INVALID_REQUEST");
    return `${error.code}: ${error.message}`;
  });

  await check("ladder exhaustion is reported as STICKER_TOO_LARGE", async () => {
    const job = await storeFixture("animated.gif", "gif");
    const error = await expectFailure(job, "STICKER_TOO_LARGE", {
      maxBytes: 1,
      ladder: [{ quality: 75, compressionLevel: 6 }],
    });
    const attempts = error.details?.attempts;
    assert(Array.isArray(attempts) && attempts.length === 1, "expected one recorded attempt in error details");
    return `${error.code}: ${error.message} (attempts=${attempts.length})`;
  });

  await check("an aborted FFmpeg attempt is reported as CONVERSION_TIMEOUT", async () => {
    const job = await storeFixture("stress-14s.mp4", "mp4");
    const error = await expectFailure(job, "CONVERSION_TIMEOUT", { attemptTimeoutMs: 1 });
    return `${error.code}: ${error.message}`;
  });

  await check("a pre-aborted signal fails retryably with CONVERSION_FAILED", async () => {
    const job = await storeFixture("animated.gif", "gif");
    const controller = new AbortController();
    controller.abort();
    const error = await expectFailure(job, "CONVERSION_FAILED", { signal: controller.signal });
    assert(error.retryable, "pre-aborted conversion should be marked retryable");
    return `${error.code}: ${error.message} (retryable=${error.retryable})`;
  });

  // ---- Housekeeping -------------------------------------------------------------

  await check("scratch directory is empty after all conversions", async () => {
    const leftovers = await readdir(scratchDir);
    assert(leftovers.length === 0, `scratch directory still contains: ${leftovers.join(", ")}`);
    return "no scratch directories leaked";
  });

  await check("only successful conversions uploaded sticker objects", async () => {
    const stickerKeys = (await storage.listKeys("stickers/")).sort();
    const expected = [...expectedStickerKeys].sort();
    assert(
      JSON.stringify(stickerKeys) === JSON.stringify(expected),
      `stored sticker keys do not match successful conversions (stored=${stickerKeys.length}, expected=${expected.length})`,
    );
    for (const key of stickerKeys) {
      assert(/^stickers\/[0-9a-f-]{36}\/sticker\.webp$/i.test(key), `unexpected sticker key ${key}`);
    }
    return `${stickerKeys.length} sticker objects, exactly matching the successful conversions`;
  });

  // ---- Summary ------------------------------------------------------------------

  const failed = results.filter((record) => !record.ok);
  console.log("");
  console.log(`Phase 0 validation: ${results.length - failed.length}/${results.length} checks passed`);
  console.log(`  storage root : ${storageDir}`);
  console.log(`  fixture dir  : ${fixturesDir}`);
  if (failed.length > 0) {
    console.log("");
    console.log("Failed checks:");
    for (const record of failed) console.log(`  - ${record.name}: ${record.detail}`);
    console.log("Artifacts kept for inspection.");
    process.exitCode = 1;
    return;
  }
  await rm(workRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 200 });
  console.log("Artifacts cleaned up.");
}

main().catch(async (error) => {
  console.error("Phase 0 validation crashed:");
  console.error(error instanceof Error ? (error.stack ?? error.message) : error);
  process.exitCode = 1;
});
