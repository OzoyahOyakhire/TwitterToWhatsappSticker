import {
  UnrecoverableError,
  Worker,
  type ConnectionOptions,
  type Job,
} from "bullmq";
import {
  completeConversion,
  markConversionFailed,
  markConversionProcessing,
  markConversionQueuedForRetry,
  type Database,
} from "@whatsapp-sticker/backend/db";
import {
  CONVERSION_QUEUE_NAME,
  createRedisConnectionOptions,
} from "@whatsapp-sticker/backend/queue";
import {
  conversionJobSchema,
  type ApiErrorCode,
  type ConversionJob,
  type ObjectStorage,
} from "@whatsapp-sticker/shared";
import { WorkerError } from "./errors";
import {
  convertToSticker,
  type ConversionPipelineOptions,
  type ConversionResult,
} from "./pipeline";

/** Persistence operations the queue consumer needs. Abstracted for unit tests. */
export interface ConversionJobStore {
  /** Claim the conversion for processing; false when it is gone or already terminal. */
  markProcessing(conversionId: string): Promise<boolean>;
  /** Release the claim after a retryable failure so BullMQ can retry. */
  requeueForRetry(conversionId: string): Promise<void>;
  /** Record a terminal failure code/message. */
  markFailed(conversionId: string, failure: { code: ApiErrorCode; message: string }): Promise<void>;
  /** Mark completed and persist the sticker row. False when no longer completable. */
  complete(conversionId: string, result: ConversionResult): Promise<boolean>;
}

export function createConversionJobStore(
  db: Database,
  now: () => Date = () => new Date(),
): ConversionJobStore {
  return {
    async markProcessing(conversionId) {
      return (await markConversionProcessing(db, conversionId, now())) !== null;
    },
    async requeueForRetry(conversionId) {
      await markConversionQueuedForRetry(db, conversionId, now());
    },
    async markFailed(conversionId, failure) {
      await markConversionFailed(db, conversionId, failure, now());
    },
    async complete(conversionId, result) {
      const completed = await completeConversion(
        db,
        conversionId,
        {
          stickerId: result.stickerId,
          stickerKey: result.stickerKey,
          sizeBytes: result.sizeBytes,
          width: result.width,
          height: result.height,
          durationSeconds: result.durationSeconds,
          frameCount: result.frameCount,
          hasAlpha: result.hasAlpha,
        },
        now(),
      );
      return completed !== null;
    },
  };
}

/** The subset of a BullMQ `Job` the processor relies on. */
export interface ProcessorJobLike {
  data: unknown;
  attemptsMade: number;
  opts?: { attempts?: number };
}

export type ConversionLogger = (entry: Record<string, unknown>) => void;

export interface ConversionProcessorDeps {
  store: ConversionJobStore;
  storage: ObjectStorage;
  ffmpegPath: string;
  ffprobePath: string;
  /** Pipeline tuning (timeouts, ladder, temp dir). */
  pipeline?: Partial<Omit<ConversionPipelineOptions, "ffmpegPath" | "ffprobePath">>;
  logger?: ConversionLogger;
}

export type ConversionProcessor = (job: ProcessorJobLike) => Promise<ConversionResult>;

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function defaultLogger(entry: Record<string, unknown>): void {
  console.log(JSON.stringify({ component: "conversion-worker", ...entry }));
}

/**
 * Build the BullMQ processor function.
 *
 * State machine per delivery:
 * - invalid payload / unclaimable row → `UnrecoverableError` (no retry)
 * - retryable `WorkerError` before the last attempt → row back to `queued`,
 *   rethrow so BullMQ retries with backoff
 * - any failure on the last attempt (or non-retryable) → row `failed` with the
 *   API error code, then `UnrecoverableError`
 * - success → upload already happened in `convertToSticker`; persist the
 *   sticker row and mark the conversion `completed`
 */
export function createConversionProcessor(deps: ConversionProcessorDeps): ConversionProcessor {
  const log = deps.logger ?? defaultLogger;

  return async (job) => {
    const parsed = conversionJobSchema.safeParse(job.data);
    if (!parsed.success) {
      log({
        level: "error",
        event: "invalid_job",
        issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      });
      throw new UnrecoverableError("Invalid conversion job payload");
    }

    const validJob: ConversionJob = parsed.data;
    const { conversionId } = validJob;
    const maxAttempts = Math.max(1, job.opts?.attempts ?? 1);
    const isFinalAttempt = job.attemptsMade + 1 >= maxAttempts;

    let claimed: boolean;
    try {
      claimed = await deps.store.markProcessing(conversionId);
    } catch (error) {
      log({ level: "error", event: "claim_failed", conversionId, message: errorMessage(error) });
      // A database blip should be retried by the queue.
      throw error;
    }
    if (!claimed) {
      log({ level: "warn", event: "not_claimable", conversionId });
      throw new UnrecoverableError("Conversion record is missing or no longer processable");
    }
    log({ level: "info", event: "started", conversionId, attempt: job.attemptsMade + 1, maxAttempts });

    try {
      const result = await convertToSticker(validJob, deps.storage, {
        ...deps.pipeline,
        ffmpegPath: deps.ffmpegPath,
        ffprobePath: deps.ffprobePath,
      });

      let completed: boolean;
      try {
        completed = await deps.store.complete(conversionId, result);
      } catch (error) {
        // Keep the claim and retry; the pipeline upload is deterministic and idempotent.
        throw new WorkerError("CONVERSION_FAILED", "Could not record the completed conversion", {
          retryable: true,
          cause: error,
        });
      }
      if (!completed) {
        // The conversion was deleted or expired while encoding. Remove the
        // just-uploaded sticker object so it does not linger without a row
        // (best effort; storage cleanup catches anything left behind).
        try {
          await deps.storage.deleteObject(result.stickerKey);
        } catch (cleanupError) {
          log({
            level: "error",
            event: "discarded_sticker_cleanup_failed",
            conversionId,
            stickerKey: result.stickerKey,
            message: errorMessage(cleanupError),
          });
        }
        log({
          level: "warn",
          event: "completion_discarded",
          conversionId,
          stickerId: result.stickerId,
          stickerKey: result.stickerKey,
        });
      }
      log({
        level: "info",
        event: "completed",
        conversionId,
        stickerId: result.stickerId,
        sizeBytes: result.sizeBytes,
        durationSeconds: result.durationSeconds,
        pipelineAttempts: result.attempts.length,
      });
      return result;
    } catch (error) {
      if (error instanceof WorkerError) {
        if (error.retryable && !isFinalAttempt) {
          try {
            await deps.store.requeueForRetry(conversionId);
          } catch (storeError) {
            log({
              level: "error",
              event: "requeue_failed",
              conversionId,
              code: error.code,
              message: errorMessage(storeError),
            });
          }
          log({
            level: "warn",
            event: "retry_scheduled",
            conversionId,
            code: error.code,
            message: error.message,
            attempt: job.attemptsMade + 1,
          });
          throw error;
        }

        try {
          await deps.store.markFailed(conversionId, { code: error.code, message: error.message });
        } catch (storeError) {
          log({
            level: "error",
            event: "mark_failed_error",
            conversionId,
            code: error.code,
            message: errorMessage(storeError),
          });
          // On a non-final attempt the row is still claimable, so let the queue retry.
          if (!isFinalAttempt) throw error;
        }
        log({
          level: "warn",
          event: "failed",
          conversionId,
          code: error.code,
          message: error.message,
          retryable: error.retryable,
          finalAttempt: isFinalAttempt,
        });
        throw new UnrecoverableError(`${error.code}: ${error.message}`);
      }

      log({
        level: "error",
        event: "unexpected_error",
        conversionId,
        message: errorMessage(error),
        finalAttempt: isFinalAttempt,
      });
      if (!isFinalAttempt) throw error;
      try {
        await deps.store.markFailed(conversionId, {
          code: "INTERNAL_ERROR",
          message: "The conversion failed unexpectedly",
        });
      } catch (storeError) {
        log({ level: "error", event: "mark_failed_error", conversionId, message: errorMessage(storeError) });
      }
      throw new UnrecoverableError("Unexpected conversion failure");
    }
  };
}

export interface StartConversionWorkerDeps extends ConversionProcessorDeps {
  redisUrl: string;
  concurrency?: number;
}

export interface RunningConversionWorker {
  worker: Worker<ConversionJob, ConversionResult>;
  close(): Promise<void>;
}

/** Start a BullMQ worker consuming the conversion queue. */
export function startConversionWorker(deps: StartConversionWorkerDeps): RunningConversionWorker {
  const log = deps.logger ?? defaultLogger;
  const processor = createConversionProcessor(deps);
  const connection: ConnectionOptions = createRedisConnectionOptions(deps.redisUrl, "worker");

  const worker = new Worker<ConversionJob, ConversionResult>(
    CONVERSION_QUEUE_NAME,
    async (job: Job<ConversionJob, ConversionResult>) => processor(job),
    { connection, concurrency: deps.concurrency ?? 1 },
  );

  worker.on("ready", () => log({ level: "info", event: "worker_ready" }));
  worker.on("error", (error) => log({ level: "error", event: "worker_error", message: errorMessage(error) }));
  worker.on("failed", (job, error) => {
    log({
      level: "warn",
      event: "job_failed",
      jobId: job?.id ?? null,
      conversionId: job?.data?.conversionId ?? null,
      attemptsMade: job?.attemptsMade ?? null,
      message: errorMessage(error),
    });
  });

  return {
    worker,
    close: async () => {
      await worker.close();
    },
  };
}
