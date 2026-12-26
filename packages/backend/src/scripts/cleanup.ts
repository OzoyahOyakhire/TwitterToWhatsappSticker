/**
 * Run one cleanup pass from the command line (cron, manual ops, tests).
 * Usage: pnpm --filter @whatsapp-sticker/backend cleanup:once
 */
import { loadServerConfig } from "../config";
import { runCleanup } from "../cleanup";
import { createDatabase } from "../db/client";
import { loadRepoEnv } from "../env";
import { createConversionQueue, createExtractionQueue } from "../queue";
import { createObjectStorage } from "../storage";

loadRepoEnv();

async function main(): Promise<void> {
  const config = loadServerConfig(process.env);
  const database = createDatabase(config.database.url, { ssl: config.database.ssl, max: 2 });
  const storage = createObjectStorage(config.storage);

  // With the Postgres queue driver there is no broker to remove jobs from: an
  // expired row is already skipped by the worker's claim queries.
  let removeJob: (jobId: string) => Promise<boolean> = async () => false;
  let closeQueues: () => Promise<void> = async () => undefined;
  if (config.queue.driver === "redis") {
    const conversionQueue = createConversionQueue(config.redis.url);
    const extractionQueue = createExtractionQueue(config.redis.url);
    removeJob = async (jobId) => {
      const conversionRemoved = await conversionQueue.removeJob(jobId);
      const extractionRemoved = await extractionQueue.removeJob(jobId);
      return conversionRemoved || extractionRemoved;
    };
    closeQueues = async () => {
      await Promise.allSettled([conversionQueue.close(), extractionQueue.close()]);
    };
  }

  try {
    const summary = await runCleanup({
      db: database.db,
      storage,
      queue: { removeJob: (jobId) => removeJob(jobId) },
      batchSize: config.retention.cleanupBatchSize,
      abandonedJobHours: config.retention.abandonedJobHours,
      logger: (entry) => {
        if (entry.level === "error") console.error(JSON.stringify({ component: "cleanup", ...entry }));
        else console.log(JSON.stringify({ component: "cleanup", ...entry }));
      },
    });
    console.log(JSON.stringify({ component: "cleanup", event: "cleanup_once_summary", ...summary }));
    if (summary.failures > 0) process.exitCode = 1;
  } finally {
    await closeQueues();
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
