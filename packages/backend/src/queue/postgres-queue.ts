import { conversionJobSchema, extractionJobSchema, type ConversionJob, type ExtractionJob } from "@whatsapp-sticker/shared";
import type { ConversionQueueLike } from "./conversion-queue";
import type { ExtractionQueueLike } from "./extraction-queue";

/**
 * Queue adapters for the Postgres-only mode (`QUEUE_DRIVER=postgres`).
 *
 * There is no external broker in this mode: a job *is* a `conversions` row.
 * - The API routes insert the row (`pending`), call `enqueue` (which validates
 *   the payload and is otherwise a no-op) and then flip the row to `queued`.
 * - The worker polls the table with `claimNextQueuedExtraction` /
 *   `claimNextQueuedConversion` (`FOR UPDATE SKIP LOCKED`), so no message can
 *   be lost or duplicated when the worker restarts.
 *
 * `removeJob` is a no-op that reports `false`: an expired/abandoned row is
 * already skipped because both claim queries only pick `queued` rows.
 */
export class PostgresConversionQueue implements ConversionQueueLike {
  async enqueue(job: ConversionJob): Promise<string> {
    const parsed = conversionJobSchema.parse(job);
    return parsed.conversionId;
  }

  async removeJob(_jobId: string): Promise<boolean> {
    return false;
  }

  async close(): Promise<void> {
    // Nothing to close: there is no broker connection.
  }
}

export class PostgresExtractionQueue implements ExtractionQueueLike {
  async enqueue(job: ExtractionJob): Promise<string> {
    const parsed = extractionJobSchema.parse(job);
    return parsed.conversionId;
  }

  async removeJob(_jobId: string): Promise<boolean> {
    return false;
  }

  async close(): Promise<void> {
    // Nothing to close: there is no broker connection.
  }
}

export function createPostgresConversionQueue(): PostgresConversionQueue {
  return new PostgresConversionQueue();
}

export function createPostgresExtractionQueue(): PostgresExtractionQueue {
  return new PostgresExtractionQueue();
}
