import { randomUUID } from "node:crypto";
import { UnrecoverableError } from "bullmq";
import { describe, expect, it } from "vitest";
import type { ClaimedConversionJob, ClaimedExtractionJob, Database } from "@whatsapp-sticker/backend/db";
import type { ExtractionService } from "@whatsapp-sticker/backend/extraction";
import type { ConversionJob, ExtractionJob, ObjectStorage } from "@whatsapp-sticker/shared";
import type { ExtractionJobStore, ExtractionProcessor } from "./extraction-consumer";
import {
  startJobPoller,
  startPostgresConversionWorker,
  startPostgresExtractionWorker,
  type JobPollerOptions,
} from "./postgres-queue-consumer";
import type { ConversionJobStore, ProcessorJobLike } from "./queue-consumer";

interface Deferred<T> {
  promise: Promise<T>;
  resolve: (value: T) => void;
  reject: (error: unknown) => void;
}

function deferred<T>(): Deferred<T> {
  let resolve!: (value: T) => void;
  let reject!: (error: unknown) => void;
  const promise = new Promise<T>((res, rej) => {
    resolve = res;
    reject = rej;
  });
  return { promise, resolve, reject };
}

async function waitFor(predicate: () => boolean, timeoutMs = 2_000): Promise<void> {
  const started = Date.now();
  while (!predicate()) {
    if (Date.now() - started > timeoutMs) throw new Error("Timed out waiting for condition");
    await new Promise((resolve) => setTimeout(resolve, 5));
  }
}

function collectingLogger(): { entries: Array<Record<string, unknown>>; log: (entry: Record<string, unknown>) => void } {
  const entries: Array<Record<string, unknown>> = [];
  return { entries, log: (entry) => entries.push(entry) };
}

interface TestClaim {
  conversionId: string;
}

function pollerOptions(overrides: Partial<JobPollerOptions<TestClaim>> = {}) {
  const logger = collectingLogger();
  const released: string[] = [];
  const invalid: string[] = [];
  const options: JobPollerOptions<TestClaim> = {
    logger: logger.log,
    claimNext: async () => null,
    buildJob: (claimed) => ({ conversionId: claimed.conversionId }),
    isValid: () => true,
    onInvalid: async (claimed) => {
      invalid.push(claimed.conversionId);
    },
    release: async (claimed) => {
      released.push(claimed.conversionId);
    },
    processor: async () => undefined,
    pollIntervalMs: 10,
    ...overrides,
  };
  return { options, logger, released, invalid };
}

describe("startJobPoller", () => {
  it("delivers a claimed job with its attempt metadata and stops cleanly", async () => {
    const seen: ProcessorJobLike[] = [];
    const queue: TestClaim[] = [{ conversionId: "job-1" }, { conversionId: "job-2" }];
    const done = deferred<void>();
    const { options } = pollerOptions({
      claimNext: async () => queue.shift() ?? null,
      processor: async (job) => {
        seen.push(job);
        if (seen.length === 2) done.resolve();
      },
    });

    const worker = startJobPoller(options);
    await done.promise;
    await worker.close();
    // close() wakes the idle wait; the poller must not claim anything afterwards.
    expect(seen).toEqual([
      { data: { conversionId: "job-1" }, attemptsMade: 0, opts: { attempts: 3 } },
      { data: { conversionId: "job-2" }, attemptsMade: 0, opts: { attempts: 3 } },
    ]);
  });

  it("retries non-terminal failures up to maxAttempts and releases the row each time", async () => {
    const seenAttempts: number[] = [];
    let deliveries = 0;
    const finished = deferred<void>();
    const { options, released, logger } = pollerOptions({
      maxAttempts: 3,
      // The same row is handed back by claimNext until it succeeds, like the DB after requeue.
      claimNext: async () => (deliveries < 3 ? { conversionId: "retry-job" } : null),
      processor: async (job) => {
        deliveries += 1;
        seenAttempts.push(job.attemptsMade);
        if (deliveries < 3) throw new Error("temporary blip");
        finished.resolve();
      },
    });

    const worker = startJobPoller(options);
    await finished.promise;
    await worker.close();

    expect(seenAttempts).toEqual([0, 1, 2]);
    // First two failures are released; the final success is not.
    expect(released).toEqual(["retry-job", "retry-job"]);
    expect(logger.entries.filter((entry) => entry.event === "retry_scheduled")).toHaveLength(2);
  });

  it("gives up after maxAttempts unexpected failures without looping forever", async () => {
    const seenAttempts: number[] = [];
    let deliveries = 0;
    const { options, released, logger } = pollerOptions({
      maxAttempts: 2,
      claimNext: async () => {
        // Claim each job once; simulate a fresh failed row after the retry.
        const next = deliveries < 2 ? { conversionId: "doomed" } : null;
        deliveries += 1;
        return next;
      },
      processor: async (job) => {
        seenAttempts.push(job.attemptsMade);
        throw new Error("still broken");
      },
    });

    const worker = startJobPoller(options);
    await waitFor(() => logger.entries.some((entry) => entry.event === "unexpected_error" && entry.finalAttempt === true));
    await worker.close();

    expect(seenAttempts).toEqual([0, 1]);
    expect(released).toEqual(["doomed"]);
    expect(logger.entries.some((entry) => entry.event === "unexpected_error" && entry.finalAttempt === true)).toBe(true);
  });

  it("resets the attempt counter after a terminal (UnrecoverableError) failure", async () => {
    let deliveries = 0;
    const seenAttempts: number[] = [];
    const finished = deferred<void>();
    const { options, released } = pollerOptions({
      claimNext: async () => (deliveries < 2 ? { conversionId: "same-id" } : null),
      processor: async (job) => {
        deliveries += 1;
        seenAttempts.push(job.attemptsMade);
        if (deliveries === 1) throw new UnrecoverableError("permanent");
        finished.resolve();
      },
    });

    const worker = startJobPoller(options);
    await finished.promise;
    await worker.close();

    // Second delivery of the same conversionId starts again at attempt 0, and
    // the terminal failure was not released for a retry.
    expect(seenAttempts).toEqual([0, 0]);
    expect(released).toEqual([]);
  });

  it("marks invalid payloads instead of sending them to the processor", async () => {
    let processorCalls = 0;
    let claimed = false;
    const { options, invalid, logger } = pollerOptions({
      claimNext: async () => {
        if (claimed) return null;
        claimed = true;
        return { conversionId: "broken" };
      },
      isValid: () => false,
      processor: async () => {
        processorCalls += 1;
      },
    });

    const worker = startJobPoller(options);
    await waitFor(() => invalid.includes("broken"));
    await worker.close();

    expect(processorCalls).toBe(0);
    expect(invalid).toEqual(["broken"]);
    expect(logger.entries.some((entry) => entry.event === "invalid_claimed_job")).toBe(true);
  });

  it("keeps polling after claim errors", async () => {
    let calls = 0;
    const finished = deferred<void>();
    const { options, logger } = pollerOptions({
      claimNext: async () => {
        calls += 1;
        if (calls === 1) throw new Error("database hiccup");
        if (calls === 2) return { conversionId: "after-error" };
        return null;
      },
      processor: async () => {
        finished.resolve();
      },
    });

    const worker = startJobPoller(options);
    await finished.promise;
    await worker.close();

    expect(logger.entries.some((entry) => entry.event === "claim_failed" && entry.message === "database hiccup")).toBe(true);
  });
});

describe("Postgres worker builders", () => {
  const fakeDb = {} as Database;
  const fakeStorage = {} as ObjectStorage;

  it("rebuilds a conversion job with the stored trim length (default 10 s)", async () => {
    const idA = randomUUID();
    const idB = randomUUID();
    const claims: ClaimedConversionJob[] = [
      { conversionId: idA, sourceKey: `conversions/${idA}/source/source.gif`, sourceFormat: "gif", trimToSeconds: 3.5 },
      { conversionId: idB, sourceKey: `conversions/${idB}/source/source.mp4`, sourceFormat: "mp4", trimToSeconds: null },
    ];
    const data: unknown[] = [];
    const done = deferred<void>();
    const worker = startPostgresConversionWorker({
      db: fakeDb,
      store: {} as ConversionJobStore,
      storage: fakeStorage,
      ffmpegPath: "ffmpeg",
      ffprobePath: "ffprobe",
      pollIntervalMs: 10,
      logger: () => undefined,
      claimNext: async () => claims.shift() ?? null,
      processor: async (job) => {
        data.push(job.data);
        if (data.length === 2) done.resolve();
        return {} as never;
      },
    });
    await done.promise;
    await worker.close();

    expect(data).toEqual([
      { conversionId: idA, sourceKey: `conversions/${idA}/source/source.gif`, sourceFormat: "gif", trimToSeconds: 3.5 },
      { conversionId: idB, sourceKey: `conversions/${idB}/source/source.mp4`, sourceFormat: "mp4", trimToSeconds: 10 },
    ] satisfies ConversionJob[]);
  });

  it("rebuilds an extraction job and validates its payload", async () => {
    const goodId = randomUUID();
    const badId = randomUUID();
    const claims: ClaimedExtractionJob[] = [
      { conversionId: goodId, url: "https://example.com/cat.gif" },
      // Too short to be a valid extraction URL: rejected before the processor.
      { conversionId: badId, url: "x" },
    ];
    const processed: unknown[] = [];
    const failures: Array<{ id: string; code: string }> = [];
    const done = deferred<void>();
    const store: ExtractionJobStore = {
      markProcessing: async () => true,
      requeueForRetry: async () => undefined,
      markFailed: async (id, failure) => {
        failures.push({ id, code: failure.code });
        done.resolve();
      },
      recordMedia: async () => true,
    };
    const worker = startPostgresExtractionWorker({
      db: fakeDb,
      store,
      storage: fakeStorage,
      extractor: {} as Pick<ExtractionService, "extract">,
      extractionEnabled: true,
      pollIntervalMs: 10,
      logger: () => undefined,
      claimNext: async () => claims.shift() ?? null,
      processor: async (job) => {
        processed.push(job.data);
        return {} as never;
      },
    });
    await done.promise;
    await worker.close();

    expect(processed).toEqual([{ conversionId: goodId, url: "https://example.com/cat.gif" }] satisfies ExtractionJob[]);
    expect(failures).toEqual([{ id: badId, code: "INTERNAL_ERROR" }]);
  });
});
