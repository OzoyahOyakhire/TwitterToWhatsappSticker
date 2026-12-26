import { Queue, type ConnectionOptions, type JobsOptions } from "bullmq";
import { conversionJobSchema, type ConversionJob } from "@whatsapp-sticker/shared";
import { createRedisConnectionOptions } from "./redis";

export const CONVERSION_QUEUE_NAME = "sticker-conversions";
export const CONVERSION_JOB_NAME = "convert";
export const DEFAULT_JOB_ATTEMPTS = 3;
export const DEFAULT_JOB_BACKOFF_MS = 5_000;
export const DEFAULT_ENQUEUE_TIMEOUT_MS = 8_000;

export interface ConversionJobOptionsOverrides {
  attempts?: number;
  backoffDelayMs?: number;
}

/**
 * Queue options for one conversion job. `jobId` is the conversion id so a
 * double-click or retried request cannot enqueue the same conversion twice
 * while a job with that id still exists in Redis.
 */
export function buildConversionJobOptions(
  conversionId: string,
  overrides: ConversionJobOptionsOverrides = {},
): JobsOptions {
  const attempts = Math.max(1, Math.floor(overrides.attempts ?? DEFAULT_JOB_ATTEMPTS));
  const delay = Math.max(0, Math.floor(overrides.backoffDelayMs ?? DEFAULT_JOB_BACKOFF_MS));
  return {
    jobId: conversionId,
    attempts,
    backoff: { type: "exponential", delay },
    removeOnComplete: { age: 60 * 60, count: 5_000 },
    removeOnFail: { age: 24 * 60 * 60, count: 5_000 },
  };
}

export class EnqueueTimeoutError extends Error {
  constructor(message = "Timed out while enqueueing the conversion job") {
    super(message);
    this.name = "EnqueueTimeoutError";
  }
}

/** Producer-side queue surface shared by the BullMQ and Postgres drivers. */
export interface ConversionQueueLike {
  enqueue(job: ConversionJob): Promise<string>;
  removeJob(jobId: string): Promise<boolean>;
  close(): Promise<void>;
}

export interface ConversionQueueOptions {
  connection: ConnectionOptions;
  /** Upper bound for one `enqueue` call so API routes never hang on Redis. */
  enqueueTimeoutMs?: number;
}

/** Producer-side wrapper around the BullMQ conversion queue. */
export class ConversionQueue implements ConversionQueueLike {
  private readonly queue: Queue<ConversionJob>;
  private readonly enqueueTimeoutMs: number;

  constructor(options: ConversionQueueOptions) {
    this.queue = new Queue<ConversionJob>(CONVERSION_QUEUE_NAME, { connection: options.connection });
    // Connection blips must be logged, never crash the API process as an
    // unhandled EventEmitter "error".
    this.queue.on("error", (error: Error) => {
      console.error("[queue] conversion queue error:", error.message);
    });
    this.enqueueTimeoutMs = options.enqueueTimeoutMs ?? DEFAULT_ENQUEUE_TIMEOUT_MS;
  }

  async enqueue(job: ConversionJob): Promise<string> {
    const parsed = conversionJobSchema.parse(job);
    const addPromise = this.queue.add(CONVERSION_JOB_NAME, parsed, buildConversionJobOptions(parsed.conversionId));
    // A timed-out add may still settle later; make sure a late rejection is not unhandled.
    void addPromise.catch(() => undefined);

    let timer: NodeJS.Timeout | undefined;
    try {
      const added = await Promise.race([
        addPromise,
        new Promise<never>((_, reject) => {
          timer = setTimeout(() => reject(new EnqueueTimeoutError()), this.enqueueTimeoutMs);
        }),
      ]);
      return added.id ?? parsed.conversionId;
    } finally {
      if (timer) clearTimeout(timer);
    }
  }

  /**
   * Best-effort removal of a job by id, used by cleanup for expired/abandoned
   * conversions. Returns true only when a job was actually removed. Never
   * throws: missing Redis or an active (locked) job simply returns false.
   */
  async removeJob(jobId: string): Promise<boolean> {
    const removal = (async (): Promise<boolean> => {
      try {
        const job = await this.queue.getJob(jobId);
        if (!job) return false;
        await job.remove();
        return true;
      } catch (error) {
        console.error("[queue] failed to remove conversion job:", error instanceof Error ? error.message : error);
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

export function createConversionQueue(redisUrl: string, enqueueTimeoutMs?: number): ConversionQueue {
  return new ConversionQueue({
    connection: createRedisConnectionOptions(redisUrl, "producer"),
    enqueueTimeoutMs,
  });
}
