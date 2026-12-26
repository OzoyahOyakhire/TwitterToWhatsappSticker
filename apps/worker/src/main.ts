/**
 * Long-running worker process.
 *
 * Deployment target: a container (Railway / Fly.io) — never a serverless
 * function, because FFmpeg needs minutes of CPU, link extraction needs
 * untrusted-network isolation, and the cleanup scheduler needs a long-lived
 * process. Three loops share this process:
 *   1. conversion worker  — FFmpeg pipeline (BullMQ `sticker-conversions`, or Postgres polling)
 *   2. extraction worker  — feature-flagged link extraction (BullMQ `sticker-extractions`, or Postgres polling)
 *   3. cleanup scheduler  — expired temporary assets and abandoned jobs
 *
 * `QUEUE_DRIVER` selects the transport: `redis` (BullMQ, the deployed default)
 * or `postgres` (Redis-free local mode where the worker polls the
 * `conversions` table).
 */
import { loadRepoEnv } from "@whatsapp-sticker/backend/env";
import { startCleanupScheduler, type CleanupScheduler } from "@whatsapp-sticker/backend/cleanup";
import { ConfigError, loadServerConfig } from "@whatsapp-sticker/backend/config";
import { createDatabase } from "@whatsapp-sticker/backend/db";
import { createConfiguredExtractionService } from "@whatsapp-sticker/backend/extraction";
import { createConversionQueue, createExtractionQueue } from "@whatsapp-sticker/backend/queue";
import { createObjectStorage } from "@whatsapp-sticker/backend/storage";
import { getFfmpegBinaries } from "./binaries";
import { createExtractionJobStore, startExtractionWorker } from "./extraction-consumer";
import { startPostgresConversionWorker, startPostgresExtractionWorker } from "./postgres-queue-consumer";
import { createConversionJobStore, startConversionWorker } from "./queue-consumer";

// One repository-root `.env` configures the web app, the worker and the CLI
// scripts; real environment variables always win (see loadRepoEnv).
loadRepoEnv();

interface StoppableWorker {
  close(): Promise<void>;
}

async function main(): Promise<void> {
  const config = loadServerConfig(process.env);
  const binaries = getFfmpegBinaries();
  const database = createDatabase(config.database.url, {
    ssl: config.database.ssl,
    max: Math.max(3, config.worker.concurrency * 2 + 1),
  });
  const storage = createObjectStorage(config.storage);
  const conversionStore = createConversionJobStore(database.db);
  const extractionStore = createExtractionJobStore(database.db);
  const extractor = createConfiguredExtractionService({
    enabled: config.extraction.enabled,
    thirdPartyBaseUrl: config.extraction.thirdPartyBaseUrl,
    timeoutMs: config.extraction.timeoutMs,
  });

  const logger = (entry: Record<string, unknown>): void => {
    const line = JSON.stringify({ component: "worker", ...entry });
    if (entry.level === "error") console.error(line);
    else console.log(line);
  };

  let conversionWorker: StoppableWorker | null = null;
  let extractionWorker: StoppableWorker | null = null;
  let cleanupScheduler: CleanupScheduler | null = null;
  let removeQueuedJob: (jobId: string) => Promise<boolean> = async () => false;
  let closeQueues: () => Promise<void> = async () => undefined;
  let shuttingDown = false;

  const shutdown = async (signal: string): Promise<void> => {
    if (shuttingDown) return;
    shuttingDown = true;
    logger({ level: "info", event: "shutdown", signal });
    try {
      await cleanupScheduler?.stop();
    } catch (error) {
      console.error("[worker] error while stopping cleanup scheduler:", error);
    }
    await Promise.allSettled([conversionWorker?.close(), extractionWorker?.close()]);
    await closeQueues();
    try {
      await database.close();
    } catch (error) {
      console.error("[worker] error while closing database pool:", error);
    }
    process.exit(0);
  };

  process.on("SIGINT", () => void shutdown("SIGINT"));
  process.on("SIGTERM", () => void shutdown("SIGTERM"));

  if (config.queue.driver === "postgres") {
    // Redis-free mode: both loops poll the conversions table.
    conversionWorker = startPostgresConversionWorker({
      db: database.db,
      store: conversionStore,
      storage,
      ffmpegPath: binaries.ffmpegPath,
      ffprobePath: binaries.ffprobePath,
      logger,
    });
    extractionWorker = startPostgresExtractionWorker({
      db: database.db,
      store: extractionStore,
      storage,
      extractor,
      extractionEnabled: config.extraction.enabled,
      logger,
    });
  } else {
    // Producer queues: used to enqueue the follow-up conversion job after
    // extraction and to drop expired jobs from BullMQ during cleanup.
    const conversionQueue = createConversionQueue(config.redis.url);
    const extractionQueue = createExtractionQueue(config.redis.url);
    removeQueuedJob = async (jobId) => {
      const conversionJobRemoved = await conversionQueue.removeJob(jobId);
      const extractionJobRemoved = await extractionQueue.removeJob(jobId);
      return conversionJobRemoved || extractionJobRemoved;
    };
    closeQueues = async () => {
      await Promise.allSettled([conversionQueue.close(), extractionQueue.close()]);
    };

    conversionWorker = startConversionWorker({
      redisUrl: config.redis.url,
      store: conversionStore,
      storage,
      ffmpegPath: binaries.ffmpegPath,
      ffprobePath: binaries.ffprobePath,
      concurrency: config.worker.concurrency,
      logger,
    });

    // The extraction worker is always attached so a disabled feature fails
    // queued extraction jobs immediately (kill switch) instead of leaving them
    // stuck in the queue.
    extractionWorker = startExtractionWorker({
      redisUrl: config.redis.url,
      store: extractionStore,
      storage,
      extractor,
      extractionEnabled: config.extraction.enabled,
      enqueueConversion: async (job) => {
        await conversionQueue.enqueue(job);
      },
      concurrency: config.worker.concurrency,
      logger,
    });
  }

  cleanupScheduler = startCleanupScheduler({
    db: database.db,
    storage,
    queue: {
      removeJob: (jobId) => removeQueuedJob(jobId),
    },
    batchSize: config.retention.cleanupBatchSize,
    abandonedJobHours: config.retention.abandonedJobHours,
    intervalMs: config.retention.cleanupIntervalMinutes * 60_000,
    logger,
  });

  logger({
    level: "info",
    event: "started",
    queueDriver: config.queue.driver,
    concurrency: config.worker.concurrency,
    storageDriver: config.storage.driver,
    extractionEnabled: config.extraction.enabled,
    extractionThirdPartyBaseUrl: config.extraction.thirdPartyBaseUrl,
    cleanupIntervalMinutes: config.retention.cleanupIntervalMinutes,
    cleanupBatchSize: config.retention.cleanupBatchSize,
    ffmpegPath: binaries.ffmpegPath,
    ffprobePath: binaries.ffprobePath,
  });
}

main().catch((error: unknown) => {
  if (error instanceof ConfigError) {
    console.error(error.message);
  } else {
    console.error("[worker] fatal startup error:", error);
  }
  process.exit(1);
});
