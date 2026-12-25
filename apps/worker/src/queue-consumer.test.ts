import { randomUUID } from "node:crypto";
import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { UnrecoverableError } from "bullmq";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import {
  LocalObjectStorage,
  sourceObjectKey,
  stickerObjectKey,
  type ObjectStorage,
} from "@whatsapp-sticker/shared";
import { getFfmpegBinaries } from "./binaries";
import { WorkerError } from "./errors";
import { runFfmpeg } from "./ffmpeg";
import {
  createConversionProcessor,
  type ConversionJobStore,
  type ConversionProcessor,
  type ConversionProcessorDeps,
  type ProcessorJobLike,
} from "./queue-consumer";

interface StoreCall {
  method: string;
  args: unknown[];
}

function createFakeStore(overrides: Partial<ConversionJobStore> = {}): { store: ConversionJobStore; calls: StoreCall[] } {
  const calls: StoreCall[] = [];
  const store: ConversionJobStore = {
    async markProcessing(conversionId) {
      calls.push({ method: "markProcessing", args: [conversionId] });
      return true;
    },
    async requeueForRetry(conversionId) {
      calls.push({ method: "requeueForRetry", args: [conversionId] });
    },
    async markFailed(conversionId, failure) {
      calls.push({ method: "markFailed", args: [conversionId, failure] });
    },
    async complete(conversionId, result) {
      calls.push({ method: "complete", args: [conversionId, result] });
      return true;
    },
    ...overrides,
  };
  return { store, calls };
}

function makeJob(
  conversionId: string,
  overrides: Record<string, unknown> = {},
  opts: { attemptsMade?: number; attempts?: number } = {},
): ProcessorJobLike {
  return {
    data: {
      conversionId,
      sourceKey: sourceObjectKey(conversionId, "gif"),
      sourceFormat: "gif",
      trimToSeconds: 10,
      ...overrides,
    },
    attemptsMade: opts.attemptsMade ?? 0,
    opts: { attempts: opts.attempts ?? 3 },
  };
}

function collectingLogger(): { entries: Array<Record<string, unknown>>; logger: (entry: Record<string, unknown>) => void } {
  const entries: Array<Record<string, unknown>> = [];
  return { entries, logger: (entry) => entries.push(entry) };
}

describe("createConversionProcessor", () => {
  const binaries = getFfmpegBinaries();
  let tmpRoot: string;

  beforeAll(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "wa-worker-processor-"));
    await mkdir(path.join(tmpRoot, "scratch"), { recursive: true });
  });

  afterAll(async () => {
    await rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  async function setupConvertibleJob(): Promise<{
    conversionId: string;
    storage: LocalObjectStorage;
    job: ProcessorJobLike;
  }> {
    const conversionId = randomUUID();
    const storage = new LocalObjectStorage({ rootDir: path.join(tmpRoot, "storage"), signingSecret: "processor-test-secret" });
    const fixturePath = path.join(tmpRoot, "fixture.gif");
    const generated = await runFfmpeg(
      binaries.ffmpegPath,
      [
        "-hide_banner", "-nostdin", "-y", "-v", "error",
        "-f", "lavfi", "-i", "testsrc2=size=96x96:rate=8:duration=1,format=rgb24",
        "-c:v", "gif",
        fixturePath,
      ],
      { timeoutMs: 60_000 },
    );
    expect(generated.exitCode).toBe(0);
    const bytes = new Uint8Array(await readFile(fixturePath));
    const key = sourceObjectKey(conversionId, "gif");
    await storage.putObject({ key, body: bytes, contentType: "image/gif" });
    return { conversionId, storage, job: makeJob(conversionId, { sourceKey: key }) };
  }

  function makeProcessor(
    deps: Pick<ConversionProcessorDeps, "store" | "storage"> & Partial<ConversionProcessorDeps>,
  ): ConversionProcessor {
    return createConversionProcessor({
      ffmpegPath: binaries.ffmpegPath,
      ffprobePath: binaries.ffprobePath,
      pipeline: { tempRootDir: path.join(tmpRoot, "scratch"), attemptTimeoutMs: 60_000, totalTimeoutMs: 120_000 },
      ...deps,
    });
  }

  it("rejects a malformed payload as unrecoverable without touching the store", async () => {
    const { store, calls } = createFakeStore();
    const { entries, logger } = collectingLogger();
    const processor = makeProcessor({ store, storage: null as unknown as ObjectStorage, logger });

    await expect(processor({ data: { conversionId: "not-a-uuid" }, attemptsMade: 0, opts: { attempts: 3 } })).rejects.toBeInstanceOf(
      UnrecoverableError,
    );
    expect(calls).toHaveLength(0);
    expect(entries[0]).toMatchObject({ event: "invalid_job" });
  });

  it("returns an unrecoverable error when the conversion cannot be claimed", async () => {
    const conversionId = randomUUID();
    const { store, calls } = createFakeStore({ markProcessing: async () => false });
    const processor = makeProcessor({ store, storage: null as unknown as ObjectStorage, logger: () => undefined });

    await expect(processor(makeJob(conversionId))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(calls).toHaveLength(0);
  });

  it("lets BullMQ retry when the database claim itself fails", async () => {
    const conversionId = randomUUID();
    const databaseError = new Error("postgres connection reset");
    const { store, calls } = createFakeStore({
      markProcessing: async () => {
        throw databaseError;
      },
    });
    const processor = makeProcessor({ store, storage: null as unknown as ObjectStorage, logger: () => undefined });

    await expect(processor(makeJob(conversionId))).rejects.toBe(databaseError);
    expect(calls).toHaveLength(0);
  });

  it("marks a non-retryable worker failure as failed and stops retrying", async () => {
    const conversionId = randomUUID();
    const { store, calls } = createFakeStore();
    const { entries, logger } = collectingLogger();
    const missingStorage = { getObject: async () => null } as unknown as ObjectStorage;
    const processor = makeProcessor({ store, storage: missingStorage, logger });

    const error = await processor(makeJob(conversionId)).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(calls.map((call) => call.method)).toEqual(["markProcessing", "markFailed"]);
    expect(calls[1]?.args[1]).toMatchObject({ code: "NOT_FOUND" });
    expect(entries.some((entry) => entry.event === "failed" && entry.code === "NOT_FOUND")).toBe(true);
  });

  it("requeues a retryable failure before the last attempt and lets BullMQ retry", async () => {
    const conversionId = randomUUID();
    const { store, calls } = createFakeStore();
    const flakyStorage = {
      getObject: async () => {
        throw new Error("storage temporarily unavailable");
      },
    } as unknown as ObjectStorage;
    const processor = makeProcessor({ store, storage: flakyStorage, logger: () => undefined });

    const error = await processor(makeJob(conversionId, {}, { attemptsMade: 0, attempts: 3 })).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(WorkerError);
    expect((error as WorkerError).code).toBe("STORAGE_ERROR");
    expect((error as WorkerError).retryable).toBe(true);
    expect(calls.map((call) => call.method)).toEqual(["markProcessing", "requeueForRetry"]);
  });

  it("marks the conversion failed once the last retryable attempt is exhausted", async () => {
    const conversionId = randomUUID();
    const { store, calls } = createFakeStore();
    const flakyStorage = {
      getObject: async () => {
        throw new Error("storage temporarily unavailable");
      },
    } as unknown as ObjectStorage;
    const processor = makeProcessor({ store, storage: flakyStorage, logger: () => undefined });

    const error = await processor(makeJob(conversionId, {}, { attemptsMade: 2, attempts: 3 })).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(calls.map((call) => call.method)).toEqual(["markProcessing", "markFailed"]);
    expect(calls[1]?.args[1]).toMatchObject({ code: "STORAGE_ERROR" });
  });

  it("completes a real conversion, stores the sticker and records it in the store", async () => {
    const { conversionId, storage, job } = await setupConvertibleJob();
    const { store, calls } = createFakeStore();
    const { entries, logger } = collectingLogger();
    const processor = makeProcessor({ store, storage, logger });

    const result = await processor(job);

    expect(result.conversionId).toBe(conversionId);
    expect(result.stickerId).toBe(conversionId);
    expect(result.stickerKey).toBe(stickerObjectKey(conversionId));
    expect(result.width).toBe(512);
    expect(result.height).toBe(512);
    expect(result.sizeBytes).toBeGreaterThan(0);
    expect(result.sizeBytes).toBeLessThanOrEqual(500 * 1024);
    expect(result.frameCount).toBeGreaterThanOrEqual(2);

    const head = await storage.headObject(stickerObjectKey(conversionId));
    expect(head).toMatchObject({ contentType: "image/webp", size: result.sizeBytes });

    expect(calls.map((call) => call.method)).toEqual(["markProcessing", "complete"]);
    expect(calls[1]?.args[0]).toBe(conversionId);
    expect(calls[1]?.args[1]).toBe(result);
    expect(entries.some((entry) => entry.event === "completed" && entry.conversionId === conversionId)).toBe(true);
  });

  it("retries the job when persisting the completed conversion fails", async () => {
    const { conversionId, storage, job } = await setupConvertibleJob();
    const { store, calls } = createFakeStore({
      complete: async () => {
        throw new Error("postgres write failed");
      },
    });
    const { entries, logger } = collectingLogger();
    const processor = makeProcessor({ store, storage, logger });

    const error = await processor({ ...job, attemptsMade: 0, opts: { attempts: 3 } }).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(WorkerError);
    expect((error as WorkerError).code).toBe("CONVERSION_FAILED");
    expect((error as WorkerError).retryable).toBe(true);
    // The sticker upload is deterministic, so a retry simply re-uploads the same key.
    expect(await storage.headObject(stickerObjectKey(conversionId))).not.toBeNull();
    expect(entries.some((entry) => entry.event === "retry_scheduled")).toBe(true);
  });

  it("returns the result but logs a warning when the conversion was deleted mid-flight", async () => {
    const { conversionId, storage, job } = await setupConvertibleJob();
    const { store, calls } = createFakeStore({ complete: async () => false });
    const { entries, logger } = collectingLogger();
    const processor = makeProcessor({ store, storage, logger });

    const result = await processor(job);

    expect(result.conversionId).toBe(conversionId);
    // `complete` was overridden without recorder bookkeeping, so only the claim is recorded.
    expect(calls.map((call) => call.method)).toEqual(["markProcessing"]);
    expect(entries.some((entry) => entry.event === "completion_discarded")).toBe(true);
    expect(entries.some((entry) => entry.event === "completed")).toBe(true);
    // The just-uploaded sticker object is removed again so no orphan lingers.
    expect(await storage.headObject(stickerObjectKey(conversionId))).toBeNull();
  });
});
