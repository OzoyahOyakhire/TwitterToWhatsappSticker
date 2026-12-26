import { Queue, type ConnectionOptions, type JobsOptions } from "bullmq";
import { extractionJobSchema, type ExtractionJob } from "@whatsapp-sticker/shared";
import {
  DEFAULT_ENQUEUE_TIMEOUT_MS,
  DEFAULT_JOB_ATTEMPTS,
  DEFAULT_JOB_BACKOFF_MS,
  EnqueueTimeoutError,
  type ConversionJobOptionsOverrides,
} from "./conversion-queue";
import { createRedisConnectionOptions } from "./redis";

export const EXTRACTION_QUEUE_NAME = "sticker-extractions";
export const EXTRACTION_JOB_NAME = "extract";

/**
 * Queue options for one link-extraction job. Uses the conversion id as the
 * BullMQ job id (its own queue, so it does not collide with the conversion
 * job) to keep double submissions idempotent.
 */
export function buildExtractionJobOptions(
  conversionId: string,
  overrides: ConversionJobOptionsOverrides = {},
): JobsOptions {
  const attempts = Math.max(1, Math.floor(overrides.attempts ?? DEFAULT_JOB_ATTEMPTS));
  const delay = Math.max(0, Math.floor(overrides.backoffDelayMs ?? DEFAULT_JOB_BACKOFF_MS));
  return {
    jobId: conversionId,
    attempts,
    backoff: { type: "exponential", delay },
    removeOnComplete: { age: 60 * 60, count: 2_000 },
    removeOnFail: { age: 24 * 60 * 60, count: 2_000 },
  };
}

/** Producer-side queue surface shared by the BullMQ and Postgres drivers. */
export interface ExtractionQueueLike {
  enqueue(job: ExtractionJob): Promise<string>;
  removeJob(jobId: string): Promise<boolean>;
  close(): Promise<void>;
}

export interface ExtractionQueueOptions {
  connection: ConnectionOptions;
  /** Upper bound for one `enqueue`/`removeJob` call so callers never hang on Redis. */
  enqueueTimeoutMs?: number;
}

/** Producer-side wrapper around the BullMQ link-extraction queue. */
export class ExtractionQueue implements ExtractionQueueLike {
  private readonly queue: Queue<ExtractionJob>;
  private readonly enqueueTimeoutMs: number;

  constructor(options: ExtractionQueueOptions) {
    this.queue = new Queue<ExtractionJob>(EXTRACTION_QUEUE_NAME, { connection: options.connection });
    this.queue.on("error", (error: Error) => {
      console.error("[queue] extraction queue error:", error.message);
    });
    this.enqueueTimeoutMs = options.enqueueTimeoutMs ?? DEFAULT_ENQUEUE_TIMEOUT_MS;
  }

  async enqueue(job: ExtractionJob): Promise<string> {
    const parsed = extractionJobSchema.parse(job);
    const addPromise = this.queue.add(EXTRACTION_JOB_NAME, parsed, buildExtractionJobOptions(parsed.conversionId));
    // A timed-out add may still settle later; make sure a late rejection is not unhandled.
    void addPromise.catch(() => undefined);

    let timer: NodeJS.Timeout | undefined;
    try {
      const added = await Promise.race([
        addPromise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new EnqueueTimeoutError("Timed out while enqueueing the extraction job")), this.enqueueTimeoutMs);
        }),
      ]);
      return added.id ?? parsed.conversionId;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /** Best-effort job removal for expired/abandoned conversions. Never throws. */
  async removeJob(jobId: string): Promise<boolean> {
    const removal = (async (): Promise<boolean> => {
      try {
        const job = await this.queue.getJob(jobId);
        if (!job) return false;
        await job.remove();
        return true;
      } catch (error) {
        console.error("[queue] failed to remove extraction job:", error instanceof Error ? error.message : error);
        return false;
      }
    })();
    void removal.catch(() => undefined);

    let timer: NodeJS.Timeout | undefined;
    try {
      return await Promise.race([
        removal,
        new Promise<boolean>((resolve) => {
          timer = setTimeout(() => resolve(false), this.enqueueTimeoutMs);
        }),
      ]);
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  async close(): Promise<void> {
    await this.queue.close();
  }
}

export function createExtractionQueue(redisUrl: string, enqueueTimeoutMs?: number): ExtractionQueue {
  return new ExtractionQueue({
    connection: createRedisConnectionOptions(redisUrl, "producer"),
    enqueueTimeoutMs,
  });
}
