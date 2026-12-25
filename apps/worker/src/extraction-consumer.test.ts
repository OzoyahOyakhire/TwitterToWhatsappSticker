import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { UnrecoverableError } from "bullmq";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ExtractionError, type ExtractedMedia } from "@whatsapp-sticker/backend/extraction";
import {
  LocalObjectStorage,
  sourceObjectKey,
  type ConversionJob,
  type ObjectStorage,
} from "@whatsapp-sticker/shared";
import {
  createExtractionProcessor,
  type ExtractionJobStore,
  type ExtractionProcessor,
  type ExtractionProcessorDeps,
} from "./extraction-consumer";
import type { ProcessorJobLike } from "./queue-consumer";

interface StoreCall {
  method: string;
  args: unknown[];
}

function createFakeStore(overrides: Partial<ExtractionJobStore> = {}): {
  store: ExtractionJobStore;
  calls: StoreCall[];
} {
  const calls: StoreCall[] = [];
  const store: ExtractionJobStore = {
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
    async recordMedia(conversionId, media) {
      calls.push({ method: "recordMedia", args: [conversionId, media] });
      return true;
    },
    ...overrides,
  };
  return { store, calls };
}

function makeJob(
  conversionId: string,
  url = "https://x.com/someone/status/123456789",
  opts: { attemptsMade?: number; attempts?: number } = {},
): ProcessorJobLike {
  return {
    data: { conversionId, url },
    attemptsMade: opts.attemptsMade ?? 0,
    opts: { attempts: opts.attempts ?? 3 },
  };
}

function collectingLogger(): { entries: Array<Record<string, unknown>>; logger: (entry: Record<string, unknown>) => void } {
  const entries: Array<Record<string, unknown>> = [];
  return { entries, logger: (entry) => entries.push(entry) };
}

const GIF_MEDIA: ExtractedMedia = {
  bytes: new TextEncoder().encode("GIF89a-extracted-media"),
  contentType: "image/gif",
  sourceFormat: "gif",
  sourcePlatform: "direct",
  sourceUrl: "https://example.com/cat.gif",
};

const MP4_X_MEDIA: ExtractedMedia = {
  bytes: Uint8Array.from([0, 0, 0, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d, 1, 2, 3]),
  contentType: "video/mp4",
  sourceFormat: "mp4",
  sourcePlatform: "x",
  sourceUrl: "https://x.com/someone/status/123456789",
};

describe("createExtractionProcessor", () => {
  let tmpRoot: string;

  beforeAll(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "wa-extraction-processor-"));
  });

  afterAll(async () => {
    await rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  function createStorage(name: string): LocalObjectStorage {
    return new LocalObjectStorage({
      rootDir: path.join(tmpRoot, `storage-${name}-${randomUUID()}`),
      signingSecret: "extraction-processor-test-secret",
    });
  }

  function createProcessor(
    deps: Partial<ExtractionProcessorDeps> & Pick<ExtractionProcessorDeps, "store">,
  ): {
    processor: ExtractionProcessor;
    enqueued: ConversionJob[];
    entries: Array<Record<string, unknown>>;
  } {
    const enqueued: ConversionJob[] = [];
    const { entries, logger } = collectingLogger();
    const processor = createExtractionProcessor({
      storage: createStorage("default"),
      extractor: { extract: async () => GIF_MEDIA },
      extractionEnabled: true,
      enqueueConversion: async (job) => {
        enqueued.push(job);
      },
      logger,
      ...deps,
    });
    return { processor, enqueued, entries };
  }

  it("rejects a malformed payload as unrecoverable without touching the store", async () => {
    const { store, calls } = createFakeStore();
    const { processor, entries } = createProcessor({ store });

    await expect(
      processor({ data: { conversionId: "nope", url: "x" }, attemptsMade: 0, opts: { attempts: 3 } }),
    ).rejects.toBeInstanceOf(UnrecoverableError);
    expect(calls).toHaveLength(0);
    expect(entries[0]).toMatchObject({ event: "invalid_job" });
  });

  it("acts as a kill switch: fails the conversion with EXTRACTION_DISABLED without extracting or claiming", async () => {
    const conversionId = randomUUID();
    const { store, calls } = createFakeStore();
    let extractorCalled = false;
    const { processor, entries, enqueued } = createProcessor({
      store,
      extractionEnabled: false,
      extractor: {
        extract: async () => {
          extractorCalled = true;
          return GIF_MEDIA;
        },
      },
    });

    const error = await processor(makeJob(conversionId)).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(extractorCalled).toBe(false);
    expect(enqueued).toHaveLength(0);
    expect(calls.map((call) => call.method)).toEqual(["markFailed"]);
    expect(calls[0]?.args).toEqual([
      conversionId,
      { code: "EXTRACTION_DISABLED", message: "Link extraction is disabled on this deployment" },
    ]);
    expect(entries.some((entry) => entry.event === "disabled")).toBe(true);
  });

  it("returns an unrecoverable error when the conversion cannot be claimed", async () => {
    const conversionId = randomUUID();
    const { store } = createFakeStore({ markProcessing: async () => false });
    let extractorCalled = false;
    const { processor, enqueued } = createProcessor({
      store,
      extractor: {
        extract: async () => {
          extractorCalled = true;
          return GIF_MEDIA;
        },
      },
    });

    await expect(processor(makeJob(conversionId))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(extractorCalled).toBe(false);
    expect(enqueued).toHaveLength(0);
  });

  it("lets BullMQ retry when the database claim itself fails", async () => {
    const conversionId = randomUUID();
    const databaseError = new Error("postgres connection reset");
    const { store } = createFakeStore({
      markProcessing: async () => {
        throw databaseError;
      },
    });
    const { processor } = createProcessor({ store });

    await expect(processor(makeJob(conversionId))).rejects.toBe(databaseError);
  });

  it("extracts media, stores it under the deterministic source key, records it and enqueues the conversion job", async () => {
    const conversionId = randomUUID();
    const storage = createStorage("success");
    const { store, calls } = createFakeStore();
    const { processor, enqueued, entries } = createProcessor({
      store,
      storage,
      extractor: { extract: async () => MP4_X_MEDIA },
    });

    const result = await processor(makeJob(conversionId));

    const expectedKey = sourceObjectKey(conversionId, "mp4");
    expect(result).toEqual({
      conversionId,
      sourceKey: expectedKey,
      sourceFormat: "mp4",
      sourcePlatform: "x",
      originalSize: MP4_X_MEDIA.bytes.byteLength,
    });
    expect(calls.map((call) => call.method)).toEqual(["markProcessing", "recordMedia"]);
    expect(calls[1]?.args).toEqual([
      conversionId,
      {
        sourceKey: expectedKey,
        sourceFormat: "mp4",
        sourcePlatform: "x",
        originalSize: MP4_X_MEDIA.bytes.byteLength,
      },
    ]);
    expect(enqueued).toEqual([
      { conversionId, sourceKey: expectedKey, sourceFormat: "mp4", trimToSeconds: 10 },
    ]);

    const stored = await storage.getObject(expectedKey);
    expect(stored).not.toBeNull();
    expect(stored?.contentType).toBe("video/mp4");
    expect(Array.from(stored?.body ?? [])).toEqual(Array.from(MP4_X_MEDIA.bytes));
    expect(entries.some((entry) => entry.event === "extracted" && entry.conversionId === conversionId)).toBe(true);
  });

  it("forwards a custom trimToSeconds to the queued conversion job", async () => {
    const conversionId = randomUUID();
    const { store } = createFakeStore();
    const { processor, enqueued } = createProcessor({ store, trimToSeconds: 6 });

    await processor(makeJob(conversionId));
    expect(enqueued[0]?.trimToSeconds).toBe(6);
  });

  it("marks non-retryable extraction failures as failed and stops retrying", async () => {
    const conversionId = randomUUID();
    const { store, calls } = createFakeStore();
    const { processor, enqueued, entries } = createProcessor({
      store,
      extractor: {
        extract: async () => {
          throw new ExtractionError("EXTRACTION_FAILED", "No downloadable video was found for this link");
        },
      },
    });

    const error = await processor(makeJob(conversionId)).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(calls.map((call) => call.method)).toEqual(["markProcessing", "markFailed"]);
    expect(calls[1]?.args[1]).toMatchObject({
      code: "EXTRACTION_FAILED",
      message: "No downloadable video was found for this link",
    });
    expect(enqueued).toHaveLength(0);
    expect(entries.some((entry) => entry.event === "failed")).toBe(true);
  });

  it("requeues a retryable failure before the last attempt and lets BullMQ retry", async () => {
    const conversionId = randomUUID();
    const { store, calls } = createFakeStore();
    const { processor, entries } = createProcessor({
      store,
      extractor: {
        extract: async () => {
          throw new ExtractionError("EXTRACTION_FAILED", "The downloader service is rate limiting requests", {
            retryable: true,
          });
        },
      },
    });

    const error = await processor(makeJob(conversionId, undefined, { attemptsMade: 0, attempts: 3 })).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ExtractionError);
    expect((error as ExtractionError).retryable).toBe(true);
    expect(calls.map((call) => call.method)).toEqual(["markProcessing", "requeueForRetry"]);
    expect(entries.some((entry) => entry.event === "retry_scheduled")).toBe(true);
  });

  it("marks the conversion failed when the last retryable attempt is exhausted", async () => {
    const conversionId = randomUUID();
    const { store, calls } = createFakeStore();
    const { processor } = createProcessor({
      store,
      extractor: {
        extract: async () => {
          throw new ExtractionError("EXTRACTION_FAILED", "The link timed out while downloading", { retryable: true });
        },
      },
    });

    const error = await processor(makeJob(conversionId, undefined, { attemptsMade: 2, attempts: 3 })).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(calls.map((call) => call.method)).toEqual(["markProcessing", "markFailed"]);
    expect(calls[1]?.args[1]).toMatchObject({ code: "EXTRACTION_FAILED" });
  });

  it("maps unsafe and empty results to their API codes", async () => {
    const conversionId = randomUUID();
    const { store, calls } = createFakeStore();
    const { processor } = createProcessor({
      store,
      extractor: {
        extract: async () => {
          throw new ExtractionError("UNSAFE_URL", "The link redirects to a private network address");
        },
      },
    });

    const error = await processor(makeJob(conversionId)).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(calls[1]?.args[1]).toMatchObject({ code: "UNSAFE_URL" });

    const emptyStore = createFakeStore();
    const emptyProcessor = createProcessor({
      store: emptyStore.store,
      extractor: { extract: async () => ({ ...GIF_MEDIA, bytes: new Uint8Array(0) }) },
    });
    await expect(emptyProcessor.processor(makeJob(randomUUID()))).rejects.toBeInstanceOf(UnrecoverableError);
    expect(emptyStore.calls[1]?.args[1]).toMatchObject({ code: "EXTRACTION_FAILED" });
  });

  it("deletes the stored media and stops when the conversion was deleted or expired mid-extraction", async () => {
    const conversionId = randomUUID();
    const storage = createStorage("discarded");
    const { store, calls } = createFakeStore({ recordMedia: async () => false });
    const { processor, enqueued, entries } = createProcessor({ store, storage });

    const error = await processor(makeJob(conversionId)).catch((caught: unknown) => caught);

    expect(error).toBeInstanceOf(UnrecoverableError);
    expect(enqueued).toHaveLength(0);
    // `recordMedia` was overridden without recorder bookkeeping, so only the claim is recorded.
    expect(calls.map((call) => call.method)).toEqual(["markProcessing"]);
    expect(await storage.headObject(sourceObjectKey(conversionId, "gif"))).toBeNull();
    expect(entries.some((entry) => entry.event === "extraction_discarded")).toBe(true);
  });

  it("treats a failed conversion enqueue as retryable and keeps the recorded media for the retry", async () => {
    const conversionId = randomUUID();
    const storage = createStorage("enqueue-fail");
    const { store, calls } = createFakeStore();
    const { processor, entries } = createProcessor({
      store,
      storage,
      enqueueConversion: async () => {
        throw new Error("redis unavailable");
      },
    });

    const error = await processor(makeJob(conversionId, undefined, { attemptsMade: 0, attempts: 3 })).catch(
      (caught: unknown) => caught,
    );

    expect(error).toBeInstanceOf(ExtractionError);
    expect((error as ExtractionError).code).toBe("EXTRACTION_FAILED");
    expect((error as ExtractionError).retryable).toBe(true);
    expect(calls.map((call) => call.method)).toEqual(["markProcessing", "recordMedia", "requeueForRetry"]);
    // The deterministic source key is kept for the retry to overwrite.
    expect(await storage.headObject(sourceObjectKey(conversionId, "gif"))).not.toBeNull();
    expect(entries.some((entry) => entry.event === "retry_scheduled")).toBe(true);
  });

  it("retries a storage write failure and marks it failed on the final attempt", async () => {
    const conversionId = randomUUID();
    const failingStorage = {
      putObject: async () => {
        throw new Error("bucket unavailable");
      },
    } as unknown as ObjectStorage;
    const { store, calls } = createFakeStore();
    const { processor } = createProcessor({ store, storage: failingStorage });

    const first = await processor(makeJob(conversionId, undefined, { attemptsMade: 0, attempts: 3 })).catch(
      (caught: unknown) => caught,
    );
    expect(first).toBeInstanceOf(ExtractionError);
    expect((first as ExtractionError).retryable).toBe(true);
    expect(calls.map((call) => call.method)).toEqual(["markProcessing", "requeueForRetry"]);

    const { store: finalStore, calls: finalCalls } = createFakeStore();
    const { processor: finalProcessor } = createProcessor({ store: finalStore, storage: failingStorage });
    const last = await finalProcessor(makeJob(conversionId, undefined, { attemptsMade: 2, attempts: 3 })).catch(
      (caught: unknown) => caught,
    );
    expect(last).toBeInstanceOf(UnrecoverableError);
    expect(finalCalls.map((call) => call.method)).toEqual(["markProcessing", "markFailed"]);
    expect(finalCalls[1]?.args[1]).toMatchObject({ code: "EXTRACTION_FAILED" });
  });
});
