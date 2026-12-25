/**
 * Run one cleanup pass from the command line (cron, manual ops, tests).
 * Usage: pnpm --filter @whatsapp-sticker/backend cleanup:once
 */
import { loadServerConfig } from "../config";
import { runCleanup } from "../cleanup";
import { createDatabase } from "../db/client";
import { createConversionQueue, createExtractionQueue } from "../queue";
import { createObjectStorage } from "../storage";

async function main(): Promise<void> {
  const config = loadServerConfig(process.env);
  const database = createDatabase(config.database.url, { ssl: config.database.ssl, max: 2 });
  const storage = createObjectStorage(config.storage);
  const conversionQueue = createConversionQueue(config.redis.url);
  const extractionQueue = createExtractionQueue(config.redis.url);

  try {
    const summary = await runCleanup({
      db: database.db,
      storage,
      queue: {
        removeJob: async (jobId) => {
          const conversionRemoved = await conversionQueue.removeJob(jobId);
          const extractionRemoved = await extractionQueue.removeJob(jobId);
          return conversionRemoved || extractionRemoved;
        },
      },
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
    await Promise.allSettled([conversionQueue.close(), extractionQueue.close()]);
    await database.close();
  }
}

main().catch((error: unknown) => {
  console.error(error instanceof Error ? error.message : error);
  process.exitCode = 1;
});
