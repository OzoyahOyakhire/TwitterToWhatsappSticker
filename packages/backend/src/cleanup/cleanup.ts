import { RETENTION, conversionPrefix, type ObjectStorage } from "@whatsapp-sticker/shared";
import {
  getConversionsByIds,
  listConversionsNeedingAssetCleanup,
  markConversionAssetsCleaned,
  type ConversionRow,
  type Database,
} from "../db";

/** Removes a queued job by id (implemented by the queue producers). */
export interface CleanupJobRemover {
  removeJob(jobId: string): Promise<boolean>;
}

export type CleanupLogger = (entry: Record<string, unknown>) => void;

export interface CleanupOptions {
  db: Database;
  storage: ObjectStorage;
  /** Optional; lets cleanup also drop expired in-flight jobs from BullMQ. */
  queue?: CleanupJobRemover;
  now?: Date;
  /** Conversions processed per run (default `RETENTION.cleanupBatchSize`). */
  batchSize?: number;
  /** In-flight rows untouched for this many hours are abandoned. */
  abandonedJobHours?: number;
  logger?: CleanupLogger;
}

export interface CleanupRunSummary {
  scannedConversions: number;
  cleanedConversions: number;
  expiredConversions: number;
  deletedObjects: number;
  orphanedObjectsDeleted: number;
  removedQueueJobs: number;
  failures: number;
}

const IN_FLIGHT_STATUSES = new Set<ConversionRow["status"]>(["pending", "queued", "processing"]);
const CONVERSION_ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;
const SWEEP_LOOKUP_CHUNK = 500;
const SWEEP_DELETE_CHUNK = 500;
const CONVERSIONS_PREFIX = "conversions/";

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

function defaultCleanupLogger(entry: Record<string, unknown>): void {
  console.log(JSON.stringify({ component: "cleanup", ...entry }));
}

/** `conversions/<uuid>/source/source.gif` → `<uuid>`; null for anything else. */
function conversionIdFromKey(key: string): string | null {
  const segments = key.split("/");
  if (segments.length < 3 || segments[0] !== "conversions") return null;
  const id = segments[1];
  return id !== undefined && CONVERSION_ID_PATTERN.test(id) ? id : null;
}

/**
 * One cleanup pass. Only temporary assets under `conversions/<id>/` are ever
 * deleted; the `stickers/` prefix and sticker rows are never touched because
 * finished stickers persist until the owner deletes them.
 *
 * Step 1 (database-driven): rows whose `expires_at` has passed, rows already
 * marked `expired`, and in-flight rows (pending/queued/processing) abandoned
 * for `abandonedJobHours` are cleaned in batches of `batchSize`. Their objects
 * are deleted, then `assets_cleaned_at` is set; abandoned in-flight rows become
 * `expired` and their queued jobs are removed best-effort.
 *
 * Step 2 (storage-driven sweep): any object under `conversions/` that belongs
 * to a missing row, an already-cleaned row, an expired row, or a row past
 * `expires_at` is deleted. This catches leftovers from deleted conversions,
 * failed uploads and rows that fell outside Step 1's batch.
 *
 * Failures are counted and logged, never thrown, so one bad row or object
 * cannot stop the rest of the pass.
 */
export async function runCleanup(options: CleanupOptions): Promise<CleanupRunSummary> {
  const log = options.logger ?? defaultCleanupLogger;
  const now = options.now ?? new Date();
  const batchSize = Math.max(1, Math.floor(options.batchSize ?? RETENTION.cleanupBatchSize));
  const abandonedJobHours = Math.max(1, options.abandonedJobHours ?? RETENTION.abandonedJobHours);
  const abandonedBefore = new Date(now.getTime() - abandonedJobHours * 60 * 60 * 1000);

  const summary: CleanupRunSummary = {
    scannedConversions: 0,
    cleanedConversions: 0,
    expiredConversions: 0,
    deletedObjects: 0,
    orphanedObjectsDeleted: 0,
    removedQueueJobs: 0,
    failures: 0,
  };

  // ---- Step 1: database-driven expiry -----------------------------------------
  let candidates: ConversionRow[];
  try {
    candidates = await listConversionsNeedingAssetCleanup(options.db, { now, abandonedBefore, limit: batchSize });
  } catch (error) {
    summary.failures += 1;
    log({ level: "error", event: "cleanup_candidates_failed", message: errorMessage(error) });
    // Without a reliable database view no storage object may be deleted.
    return summary;
  }

  for (const row of candidates) {
    summary.scannedConversions += 1;
    try {
      const keys = await options.storage.listKeys(conversionPrefix(row.id));
      if (keys.length > 0) {
        await options.storage.deleteObjects(keys);
        summary.deletedObjects += keys.length;
      }

      const updated = await markConversionAssetsCleaned(options.db, row.id, now);
      if (updated === null) {
        // Another cleanup run finalised this row concurrently.
        continue;
      }
      summary.cleanedConversions += 1;

      const wasInFlight = IN_FLIGHT_STATUSES.has(row.status);
      if (wasInFlight) {
        summary.expiredConversions += 1;
        if (options.queue) {
          let removed = false;
          try {
            removed = await options.queue.removeJob(row.id);
          } catch {
            removed = false;
          }
          if (removed) summary.removedQueueJobs += 1;
        }
      }

      log({
        level: "info",
        event: "conversion_assets_cleaned",
        conversionId: row.id,
        previousStatus: row.status,
        status: updated.status,
        deletedObjects: keys.length,
        expiredJob: wasInFlight,
      });
    } catch (error) {
      summary.failures += 1;
      log({
        level: "error",
        event: "cleanup_conversion_failed",
        conversionId: row.id,
        message: errorMessage(error),
      });
    }
  }

  // ---- Step 2: orphan sweep under conversions/ --------------------------------
  let allKeys: string[];
  try {
    allKeys = await options.storage.listKeys(CONVERSIONS_PREFIX);
  } catch (error) {
    summary.failures += 1;
    log({ level: "error", event: "cleanup_sweep_list_failed", message: errorMessage(error) });
    return summary;
  }
  if (allKeys.length === 0) return summary;

  const candidateIds = new Set<string>();
  for (const key of allKeys) {
    const id = conversionIdFromKey(key);
    if (id !== null) candidateIds.add(id);
  }

  const rowsById = new Map<string, ConversionRow>();
  try {
    const ids = [...candidateIds];
    for (let start = 0; start < ids.length; start += SWEEP_LOOKUP_CHUNK) {
      const rows = await getConversionsByIds(options.db, ids.slice(start, start + SWEEP_LOOKUP_CHUNK));
      for (const row of rows) rowsById.set(row.id, row);
    }
  } catch (error) {
    summary.failures += 1;
    log({ level: "error", event: "cleanup_sweep_lookup_failed", message: errorMessage(error) });
    // Ownership of the objects cannot be verified; delete nothing.
    return summary;
  }

  const nowMs = now.getTime();
  const orphanKeys = allKeys.filter((key) => {
    const id = conversionIdFromKey(key);
    if (id === null) return true;
    const row = rowsById.get(id);
    if (row === undefined) return true;
    if (row.assetsCleanedAt !== null) return true;
    if (row.status === "expired") return true;
    return row.expiresAt !== null && row.expiresAt.getTime() <= nowMs;
  });

  for (let start = 0; start < orphanKeys.length; start += SWEEP_DELETE_CHUNK) {
    const batch = orphanKeys.slice(start, start + SWEEP_DELETE_CHUNK);
    try {
      await options.storage.deleteObjects(batch);
      summary.orphanedObjectsDeleted += batch.length;
    } catch (error) {
      summary.failures += 1;
      log({
        level: "error",
        event: "cleanup_sweep_delete_failed",
        count: batch.length,
        message: errorMessage(error),
      });
    }
  }

  return summary;
}
