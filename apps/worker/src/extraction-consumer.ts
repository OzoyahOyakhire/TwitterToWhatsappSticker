import { UnrecoverableError, Worker, type ConnectionOptions, type Job } from "bullmq";
import {
  markConversionFailed,
  markConversionProcessing,
  markConversionQueuedForRetry,
  recordExtractedMedia,
  type Database,
  type RecordExtractedMediaInput,
} from "@whatsapp-sticker/backend/db";
import { ExtractionError, type ExtractionService } from "@whatsapp-sticker/backend/extraction";
import { EXTRACTION_QUEUE_NAME, createRedisConnectionOptions } from "@whatsapp-sticker/backend/queue";
import {
  SOURCE_FORMAT_INFO,
  STICKER_SPEC,
  UPLOAD_LIMITS,
  extractionJobSchema,
  sourceObjectKey,
  type ApiErrorCode,
  type ConversionJob,
  type ExtractionJob,
  type ObjectStorage,
  type SourceFormat,
} from "@whatsapp-sticker/shared";
import type { ConversionLogger, ProcessorJobLike } from "./queue-consumer";

/** Persistence operations the extraction consumer needs (fakeable in tests). */
export interface ExtractionJobStore {
  /** Claim the conversion for extraction; false when it is gone or already terminal. */
  markProcessing(conversionId: string): Promise<boolean>;
  /** Release the claim after a retryable failure so BullMQ can retry. */
  requeueForRetry(conversionId: string): Promise<void>;
  /** Record a terminal failure code/message. */
  markFailed(conversionId: string, failure: { code: ApiErrorCode; message: string }): Promise<void>;
  /** Attach the downloaded source media and move the row back to `queued`. */
  recordMedia(conversionId: string, media: RecordExtractedMediaInput): Promise<boolean>;
}

export function createExtractionJobStore(
  db: Database,
  now: () => Date = () => new Date(),
): ExtractionJobStore {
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
    async recordMedia(conversionId, media) {
      return (await recordExtractedMedia(db, conversionId, media, now())) !== null;
    },
  };
}

export interface ExtractionJobResult {
  conversionId: string;
  sourceKey: string;
  sourceFormat: SourceFormat;
  sourcePlatform: string;
  originalSize: number;
}

export type ExtractionProcessor = (job: ProcessorJobLike) => Promise<ExtractionJobResult>;

export interface ExtractionProcessorDeps {
  store: ExtractionJobStore;
  storage: ObjectStorage;
  /** Link-to-media resolver (the configured provider chain). */
  extractor: Pick<ExtractionService, "extract">;
  /** Feature flag / kill switch, re-checked for every job inside the worker. */
  extractionEnabled: boolean;
  /** Enqueue the follow-up conversion job after media is stored. */
  enqueueConversion: (job: ConversionJob) => Promise<void>;
  /** Sticker length forwarded to the conversion job (default 10 s). */
  trimToSeconds?: number;
  logger?: ConversionLogger;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function defaultLogger(entry: Record<string, unknown>): void {
  console.log(JSON.stringify({ component: "extraction-worker", ...entry }));
}

/**
 * Build the BullMQ processor for link extraction.
 *
 * State machine per delivery:
 * - feature flag off → conversion marked `failed` with `EXTRACTION_DISABLED`
 * - invalid payload / unclaimable row → `UnrecoverableError`
 * - retryable `ExtractionError` before the last attempt → row back to `queued`,
 *   rethrow so BullMQ retries with backoff
 * - any failure on the last attempt (or non-retryable) → row `failed` with the
 *   API error code, then `UnrecoverableError`
 * - success → source media stored under `conversions/<id>/source/…`, row
 *   updated with media facts and set to `queued`, conversion job enqueued
 */
export function createExtractionProcessor(deps: ExtractionProcessorDeps): ExtractionProcessor {
  const log = deps.logger ?? defaultLogger;
  const trimToSeconds = deps.trimToSeconds ?? STICKER_SPEC.maxDurationSeconds;

  return async (job) => {
    const parsed = extractionJobSchema.safeParse(job.data);
    if (!parsed.success) {
      log({
        level: "error",
        event: "invalid_job",
        issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      });
      throw new UnrecoverableError("Invalid extraction job payload");
    }

    const validJob: ExtractionJob = parsed.data;
    const { conversionId } = validJob;
    const maxAttempts = Math.max(1, job.opts?.attempts ?? 1);
    const isFinalAttempt = job.attemptsMade + 1 >= maxAttempts;

    if (!deps.extractionEnabled) {
      // Kill switch: no network access and no storage writes once the flag is off.
      try {
        await deps.store.markFailed(conversionId, {
          code: "EXTRACTION_DISABLED",
          message: "Link extraction is disabled on this deployment",
        });
      } catch (error) {
        log({ level: "error", event: "mark_failed_error", conversionId, message: errorMessage(error) });
      }
      log({ level: "warn", event: "disabled", conversionId });
      throw new UnrecoverableError("EXTRACTION_DISABLED: Link extraction is disabled on this deployment");
    }

    let claimed: boolean;
    try {
      claimed = await deps.store.markProcessing(conversionId);
    } catch (error) {
      log({ level: "error", event: "claim_failed", conversionId, message: errorMessage(error) });
      throw error;
    }
    if (!claimed) {
      log({ level: "warn", event: "not_claimable", conversionId });
      throw new UnrecoverableError("Conversion record is missing or no longer processable");
    }
    log({ level: "info", event: "started", conversionId, attempt: job.attemptsMade + 1, maxAttempts });

    try {
      const media = await deps.extractor.extract(validJob.url);
      if (media.bytes.byteLength === 0) {
        throw new ExtractionError("EXTRACTION_FAILED", "The extracted media is empty");
      }
      if (media.bytes.byteLength > UPLOAD_LIMITS.maxSourceBytes) {
        throw new ExtractionError("FILE_TOO_LARGE", "The linked media exceeds the upload size limit");
      }

      const sourceKey = sourceObjectKey(conversionId, SOURCE_FORMAT_INFO[media.sourceFormat].extension);
      try {
        await deps.storage.putObject({
          key: sourceKey,
          body: media.bytes,
          contentType:
            media.contentType ||
            SOURCE_FORMAT_INFO[media.sourceFormat].mimeTypes[0] ||
            "application/octet-stream",
          cacheControl: "private, no-store",
          metadata: { conversionId },
        });
      } catch (error) {
        throw new ExtractionError("EXTRACTION_FAILED", "The extracted media could not be stored", {
          retryable: true,
          cause: error,
        });
      }

      let recorded: boolean;
      try {
        recorded = await deps.store.recordMedia(conversionId, {
          sourceKey,
          sourceFormat: media.sourceFormat,
          sourcePlatform: media.sourcePlatform,
          originalSize: media.bytes.byteLength,
        });
      } catch (error) {
        throw new ExtractionError("EXTRACTION_FAILED", "Could not record the extracted media", {
          retryable: true,
          cause: error,
        });
      }
      if (!recorded) {
        // The conversion was deleted or expired while extracting; don't leave the object behind.
        try {
          await deps.storage.deleteObject(sourceKey);
        } catch {
          // Cleanup's orphan sweep removes it later.
        }
        log({ level: "warn", event: "extraction_discarded", conversionId, sourceKey });
        throw new UnrecoverableError("Conversion record is missing or no longer processable");
      }

      try {
        await deps.enqueueConversion({
          conversionId,
          sourceKey,
          sourceFormat: media.sourceFormat,
          trimToSeconds,
        });
      } catch (error) {
        // The row is `queued` with media recorded; a retry re-extracts and
        // re-enqueues (the source key is deterministic and overwritten).
        throw new ExtractionError("EXTRACTION_FAILED", "The conversion queue is unavailable", {
          retryable: true,
          cause: error,
        });
      }

      log({
        level: "info",
        event: "extracted",
        conversionId,
        sourceFormat: media.sourceFormat,
        sourcePlatform: media.sourcePlatform,
        originalSize: media.bytes.byteLength,
      });
      return {
        conversionId,
        sourceKey,
        sourceFormat: media.sourceFormat,
        sourcePlatform: media.sourcePlatform,
        originalSize: media.bytes.byteLength,
      };
    } catch (error) {
      if (error instanceof ExtractionError) {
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

      if (error instanceof UnrecoverableError) throw error;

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
          message: "The extraction failed unexpectedly",
        });
      } catch (storeError) {
        log({ level: "error", event: "mark_failed_error", conversionId, message: errorMessage(storeError) });
      }
      throw new UnrecoverableError("Unexpected extraction failure");
    }
  };
}

export interface StartExtractionWorkerDeps extends ExtractionProcessorDeps {
  redisUrl: string;
  concurrency?: number;
}

export interface RunningExtractionWorker {
  worker: Worker<ExtractionJob, ExtractionJobResult>;
  close(): Promise<void>;
}

/** Start a BullMQ worker consuming the link-extraction queue. */
export function startExtractionWorker(deps: StartExtractionWorkerDeps): RunningExtractionWorker {
  const log = deps.logger ?? defaultLogger;
  const processor = createExtractionProcessor(deps);
  const connection: ConnectionOptions = createRedisConnectionOptions(deps.redisUrl, "worker");

  const worker = new Worker<ExtractionJob, ExtractionJobResult>(
    EXTRACTION_QUEUE_NAME,
    async (job: Job<ExtractionJob, ExtractionJobResult>) => processor(job),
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
