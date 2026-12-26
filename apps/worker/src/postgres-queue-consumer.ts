/**
 * Postgres queue consumers (`QUEUE_DRIVER=postgres`).
 *
 * The Redis-free local mode replaces BullMQ with the `conversions` table
 * itself: the API routes only insert/update rows, and these pollers claim
 * queued rows with `FOR UPDATE SKIP LOCKED` (see `claimNextQueuedExtraction` /
 * `claimNextQueuedConversion` in the backend repositories).
 *
 * The processors are the exact same state machines used by the BullMQ
 * consumers (`createConversionProcessor` / `createExtractionProcessor`); this
 * module only supplies the delivery loop, which hands each claimed row to the
 * processor with an attempt counter kept in memory. Retries are therefore
 * immediate (no exponential backoff) and reset if the worker restarts — fine
 * for a single local worker, which is all this mode is meant for.
 */
import { UnrecoverableError } from "bullmq";
import {
  claimNextQueuedConversion,
  claimNextQueuedExtraction,
  type ClaimedConversionJob,
  type ClaimedExtractionJob,
  type Database,
} from "@whatsapp-sticker/backend/db";
import type { ExtractionService } from "@whatsapp-sticker/backend/extraction";
import {
  STICKER_SPEC,
  conversionJobSchema,
  extractionJobSchema,
  type ConversionJob,
  type ExtractionJob,
  type ObjectStorage,
} from "@whatsapp-sticker/shared";
import {
  createExtractionProcessor,
  type ExtractionJobStore,
  type ExtractionProcessor,
} from "./extraction-consumer";
import {
  createConversionProcessor,
  type ConversionJobStore,
  type ConversionLogger,
  type ConversionProcessor,
  type ConversionProcessorDeps,
  type ProcessorJobLike,
} from "./queue-consumer";

/** How often an idle poller checks the table for new work. */
export const DEFAULT_POLL_INTERVAL_MS = 400;
/** Deliveries per job, matching the BullMQ queues' `attempts: 3`. */
export const POSTGRES_MAX_ATTEMPTS = 3;

export interface PollingWorker {
  close(): Promise<void>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

interface ClaimableJob {
  conversionId: string;
}

export interface JobPollerOptions<C extends ClaimableJob> {
  /** Structured logger (same shape as the BullMQ consumers). */
  logger: (entry: Record<string, unknown>) => void;
  /** Claim the next queued row (already moved to `processing`), or null. */
  claimNext: () => Promise<C | null>;
  /** Rebuild the queue job payload from the claimed row. */
  buildJob: (claimed: C) => unknown;
  /** Validate the payload before handing it to the processor. */
  isValid: (data: unknown) => boolean;
  /** Mark an invalid claimed row as failed so it is not retried. */
  onInvalid: (claimed: C) => Promise<void>;
  /** Make a row claimable again after an unexpected (non-terminal) failure. */
  release: (claimed: C) => Promise<void>;
  /** Shared BullMQ processor. */
  processor: (job: ProcessorJobLike) => Promise<unknown>;
  maxAttempts?: number;
  pollIntervalMs?: number;
}

/**
 * Delivery loop for one job kind. Exposed for tests; production code uses
 * {@link startPostgresConversionWorker} / {@link startPostgresExtractionWorker}.
 */
export function startJobPoller<C extends ClaimableJob>(options: JobPollerOptions<C>): PollingWorker {
  const log = options.logger;
  const maxAttempts = Math.max(1, Math.floor(options.maxAttempts ?? POSTGRES_MAX_ATTEMPTS));
  const pollIntervalMs = Math.max(10, Math.floor(options.pollIntervalMs ?? DEFAULT_POLL_INTERVAL_MS));
  /** Deliveries already made for a job that is waiting for a retry. */
  const attempts = new Map<string, number>();

  let stopped = false;
  let idleTimer: NodeJS.Timeout | null = null;
  let wakeIdle: (() => void) | null = null;

  function wait(ms: number): Promise<void> {
    return new Promise<void>((resolve) => {
      wakeIdle = () => {
        if (idleTimer) clearTimeout(idleTimer);
        idleTimer = null;
        wakeIdle = null;
        resolve();
      };
      idleTimer = setTimeout(() => {
        idleTimer = null;
        wakeIdle = null;
        resolve();
      }, ms);
    });
  }

  async function processClaim(claimed: C): Promise<void> {
    const { conversionId } = claimed;
    const attemptsMade = attempts.get(conversionId) ?? 0;
    const data = options.buildJob(claimed);

    if (!options.isValid(data)) {
      log({ level: "error", event: "invalid_claimed_job", conversionId });
      attempts.delete(conversionId);
      try {
        await options.onInvalid(claimed);
      } catch (error) {
        log({ level: "error", event: "mark_failed_error", conversionId, message: errorMessage(error) });
      }
      return;
    }

    try {
      await options.processor({ data, attemptsMade, opts: { attempts: maxAttempts } });
      attempts.delete(conversionId);
    } catch (error) {
      if (error instanceof UnrecoverableError) {
        attempts.delete(conversionId);
        return;
      }
      // Retryable failure. The processor already put the row back to `queued`
      // for a retryable WorkerError/ExtractionError; `release` also covers
      // errors thrown before that point (for example a database blip while
      // claiming the row) so the row can never be stranded in `processing`.
      const nextAttempt = attemptsMade + 1;
      if (nextAttempt >= maxAttempts) {
        attempts.delete(conversionId);
        log({
          level: "error",
          event: "unexpected_error",
          conversionId,
          message: errorMessage(error),
          finalAttempt: true,
        });
        return;
      }
      attempts.set(conversionId, nextAttempt);
      log({
        level: "warn",
        event: "retry_scheduled",
        conversionId,
        attempt: nextAttempt,
        message: errorMessage(error),
      });
      try {
        await options.release(claimed);
      } catch (releaseError) {
        log({
          level: "error",
          event: "requeue_failed",
          conversionId,
          message: errorMessage(releaseError),
        });
      }
    }
  }

  async function run(): Promise<void> {
    while (!stopped) {
      let claimed: C | null;
      try {
        claimed = await options.claimNext();
      } catch (error) {
        if (stopped) break;
        log({ level: "error", event: "claim_failed", message: errorMessage(error) });
        await wait(pollIntervalMs);
        continue;
      }
      if (stopped) break;
      if (claimed === null) {
        await wait(pollIntervalMs);
        continue;
      }
      try {
        await processClaim(claimed);
      } catch (error) {
        // processClaim handles its own failures; this is the last line of defence
        // so one bad job can never kill the polling loop.
        log({ level: "error", event: "unexpected_error", conversionId: claimed.conversionId, message: errorMessage(error) });
      }
    }
  }

  const running = run().catch((error: unknown) => {
    log({ level: "error", event: "poller_stopped", message: errorMessage(error) });
  });

  return {
    close: async () => {
      stopped = true;
      wakeIdle?.();
      await running;
    },
  };
}

// ---- Conversion worker ----------------------------------------------------------

export interface StartPostgresConversionWorkerDeps {
  db: Database;
  store: ConversionJobStore;
  storage: ObjectStorage;
  ffmpegPath: string;
  ffprobePath: string;
  pipeline?: ConversionProcessorDeps["pipeline"];
  maxAttempts?: number;
  pollIntervalMs?: number;
  logger?: ConversionLogger;
  /** Test seams. */
  claimNext?: () => Promise<ClaimedConversionJob | null>;
  processor?: ConversionProcessor;
}

/** Poll the `conversions` table for uploaded/extracted media waiting to encode. */
export function startPostgresConversionWorker(deps: StartPostgresConversionWorkerDeps): PollingWorker {
  const log: ConversionLogger =
    deps.logger ?? ((entry) => console.log(JSON.stringify({ component: "conversion-worker", ...entry })));
  const processor =
    deps.processor ??
    createConversionProcessor({
      store: deps.store,
      storage: deps.storage,
      ffmpegPath: deps.ffmpegPath,
      ffprobePath: deps.ffprobePath,
      ...(deps.pipeline !== undefined ? { pipeline: deps.pipeline } : {}),
      logger: log,
    });
  const claimNext = deps.claimNext ?? (() => claimNextQueuedConversion(deps.db));

  return startJobPoller<ClaimedConversionJob>({
    logger: log,
    claimNext,
    buildJob: (claimed): ConversionJob => ({
      conversionId: claimed.conversionId,
      sourceKey: claimed.sourceKey,
      sourceFormat: claimed.sourceFormat,
      trimToSeconds: claimed.trimToSeconds ?? STICKER_SPEC.maxDurationSeconds,
    }),
    isValid: (data) => conversionJobSchema.safeParse(data).success,
    onInvalid: async (claimed) => {
      await deps.store.markFailed(claimed.conversionId, {
        code: "INTERNAL_ERROR",
        message: "The stored conversion job is invalid",
      });
    },
    release: async (claimed) => {
      await deps.store.requeueForRetry(claimed.conversionId);
    },
    processor,
    ...(deps.maxAttempts !== undefined ? { maxAttempts: deps.maxAttempts } : {}),
    ...(deps.pollIntervalMs !== undefined ? { pollIntervalMs: deps.pollIntervalMs } : {}),
  });
}

// ---- Extraction worker ----------------------------------------------------------

export interface StartPostgresExtractionWorkerDeps {
  db: Database;
  store: ExtractionJobStore;
  storage: ObjectStorage;
  /** Link-to-media resolver (the configured provider chain). */
  extractor: Pick<ExtractionService, "extract">;
  /** Feature flag / kill switch, re-checked for every job inside the worker. */
  extractionEnabled: boolean;
  /** Sticker length forwarded to the conversion job (default 10 s). */
  trimToSeconds?: number;
  maxAttempts?: number;
  pollIntervalMs?: number;
  logger?: ConversionLogger;
  /** Test seams. */
  claimNext?: () => Promise<ClaimedExtractionJob | null>;
  processor?: ExtractionProcessor;
}

/**
 * Poll the `conversions` table for pasted links waiting to be extracted.
 * On success `recordExtractedMedia` puts the row back in `queued` with its
 * media attached, which is exactly what the conversion poller looks for — so
 * `enqueueConversion` is a no-op here.
 */
export function startPostgresExtractionWorker(deps: StartPostgresExtractionWorkerDeps): PollingWorker {
  const log: ConversionLogger =
    deps.logger ?? ((entry) => console.log(JSON.stringify({ component: "extraction-worker", ...entry })));
  const processor =
    deps.processor ??
    createExtractionProcessor({
      store: deps.store,
      storage: deps.storage,
      extractor: deps.extractor,
      extractionEnabled: deps.extractionEnabled,
      enqueueConversion: async (_job: ConversionJob) => undefined,
      ...(deps.trimToSeconds !== undefined ? { trimToSeconds: deps.trimToSeconds } : {}),
      logger: log,
    });
  const claimNext = deps.claimNext ?? (() => claimNextQueuedExtraction(deps.db));

  return startJobPoller<ClaimedExtractionJob>({
    logger: log,
    claimNext,
    buildJob: (claimed): ExtractionJob => ({ conversionId: claimed.conversionId, url: claimed.url }),
    isValid: (data) => extractionJobSchema.safeParse(data).success,
    onInvalid: async (claimed) => {
      await deps.store.markFailed(claimed.conversionId, {
        code: "INTERNAL_ERROR",
        message: "The stored extraction job is invalid",
      });
    },
    release: async (claimed) => {
      await deps.store.requeueForRetry(claimed.conversionId);
    },
    processor,
    ...(deps.maxAttempts !== undefined ? { maxAttempts: deps.maxAttempts } : {}),
    ...(deps.pollIntervalMs !== undefined ? { pollIntervalMs: deps.pollIntervalMs } : {}),
  });
}
