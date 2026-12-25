import { randomUUID } from "node:crypto";
import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import {
  LocalObjectStorage,
  intermediateObjectKey,
  sourceObjectKey,
  stickerObjectKey,
  type ObjectStorage,
  type SourceFormat,
} from "@whatsapp-sticker/shared";
import { createDatabase, type DatabaseHandle } from "../db/client";
import { runMigrations } from "../db/migrate";
import {
  completeConversion,
  createConversion,
  createExtractionConversion,
  getConversionById,
  getStickerById,
  markConversionFailed,
} from "../db/repositories";
import { conversions } from "../db/schema";
import { runCleanup, type CleanupLogger } from "./cleanup";
import { startCleanupScheduler } from "./scheduler";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;
const HOUR_MS = 60 * 60 * 1000;

/**
 * Cleanup integration tests against a real PostgreSQL database and a real
 * LocalObjectStorage bucket directory. Skipped unless TEST_DATABASE_URL is set.
 */
describe.skipIf(!TEST_DATABASE_URL)("cleanup", () => {
  let handle: DatabaseHandle;
  let tempRoot: string;
  let storageDir: string;
  let storage: LocalObjectStorage;
  const NOW = new Date("2026-06-01T12:00:00.000Z");

  beforeAll(async () => {
    handle = createDatabase(TEST_DATABASE_URL as string, { max: 4 });
    await runMigrations(handle.db);
    tempRoot = await mkdtemp(path.join(os.tmpdir(), "wa-cleanup-test-"));
    storageDir = path.join(tempRoot, "storage");
  });

  afterAll(async () => {
    await handle?.close();
    if (tempRoot) await rm(tempRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  beforeEach(async () => {
    await handle.db.delete(conversions);
    await rm(storageDir, { recursive: true, force: true });
    storage = new LocalObjectStorage({ rootDir: storageDir, signingSecret: "cleanup-test-secret" });
  });

  function silentLogger(): { entries: Array<Record<string, unknown>>; logger: CleanupLogger } {
    const entries: Array<Record<string, unknown>> = [];
    return { entries, logger: (entry) => entries.push(entry) };
  }

  async function put(key: string, body = "x"): Promise<void> {
    await storage.putObject({ key, body: new TextEncoder().encode(body), contentType: "application/octet-stream" });
  }

  async function exists(key: string): Promise<boolean> {
    return (await storage.headObject(key)) !== null;
  }

  interface SeedOptions {
    format?: SourceFormat;
    status?: "completed" | "failed" | "pending" | "queued" | "processing";
    createdAt?: Date;
    updatedAt?: Date;
    expiresAt?: Date;
  }

  /** Seed a conversion row plus its source/intermediate objects. */
  async function seedConversion(options: SeedOptions = {}): Promise<{ id: string; sourceKey: string; intermediateKey: string; stickerKey: string }> {
    const id = randomUUID();
    const format = options.format ?? "gif";
    const createdAt = options.createdAt ?? new Date(NOW.getTime() - 25 * HOUR_MS);
    const expiresAt = options.expiresAt ?? new Date(NOW.getTime() - HOUR_MS);
    const sourceKey = sourceObjectKey(id, format === "apng" ? "apng" : format);
    const intermediateKey = intermediateObjectKey(id, "scratch.webp");
    const stickerKey = stickerObjectKey(id);

    await createConversion(handle.db, {
      id,
      sourceUrl: null,
      sourcePlatform: "upload",
      sourceKey,
      sourceFormat: format,
      originalSize: 10,
      expiresAt,
      now: createdAt,
    });
    await put(sourceKey, "source-bytes");
    await put(intermediateKey, "intermediate-bytes");

    const status = options.status ?? "failed";
    if (status === "completed") {
      await put(stickerKey, "RIFF....WEBP");
      await completeConversion(
        handle.db,
        id,
        {
          stickerId: id,
          stickerKey,
          sizeBytes: 11,
          width: 512,
          height: 512,
          durationSeconds: 2,
          frameCount: 10,
          hasAlpha: true,
        },
        createdAt,
      );
    } else if (status === "failed") {
      await markConversionFailed(handle.db, id, { code: "CONVERSION_FAILED", message: "boom" }, createdAt);
    }
    if (options.updatedAt || (status !== "completed" && status !== "failed")) {
      await handle.db
        .update(conversions)
        .set({
          status,
          ...(options.updatedAt ? { updatedAt: options.updatedAt } : {}),
        })
        .where(eq(conversions.id, id));
    }
    return { id, sourceKey, intermediateKey, stickerKey };
  }

  function recordingQueue(removed: string[] = []) {
    return {
      removed,
      queue: {
        removeJob: async (jobId: string) => {
          removed.push(jobId);
          return true;
        },
      },
    };
  }

  it("removes temp objects of an expired completed conversion but keeps its sticker and row", async () => {
    const seeded = await seedConversion({ status: "completed" });
    const { logger } = silentLogger();

    const summary = await runCleanup({ db: handle.db, storage, now: NOW, batchSize: 100, abandonedJobHours: 24, logger });

    expect(summary).toMatchObject({
      scannedConversions: 1,
      cleanedConversions: 1,
      expiredConversions: 0,
      deletedObjects: 2,
      orphanedObjectsDeleted: 0,
      removedQueueJobs: 0,
      failures: 0,
    });
    expect(await exists(seeded.sourceKey)).toBe(false);
    expect(await exists(seeded.intermediateKey)).toBe(false);
    // The finished sticker persists until the owner deletes it.
    expect(await exists(seeded.stickerKey)).toBe(true);
    expect(await getStickerById(handle.db, seeded.id)).not.toBeNull();

    const row = await getConversionById(handle.db, seeded.id);
    expect(row?.status).toBe("completed");
    expect(row?.assetsCleanedAt?.toISOString()).toBe(NOW.toISOString());
    expect(row?.outputMediaUrl).toBe(seeded.stickerKey);
    expect(row?.outputSize).toBe(11);
    expect(row?.duration).toBe(2);

    // A second run does nothing: cleaned rows are not selected again.
    const second = await runCleanup({ db: handle.db, storage, now: NOW, batchSize: 100, abandonedJobHours: 24, logger });
    expect(second).toMatchObject({ scannedConversions: 0, cleanedConversions: 0, deletedObjects: 0, orphanedObjectsDeleted: 0 });
  });

  it("expires abandoned in-flight jobs, deletes their objects and removes queued jobs", async () => {
    const abandonedAt = new Date(NOW.getTime() - 25 * HOUR_MS);
    const pendingExpired = await seedConversion({
      status: "pending",
      expiresAt: new Date(NOW.getTime() - HOUR_MS),
      updatedAt: abandonedAt,
    });
    // Still inside temporaryAssetHours (48h) but abandoned for > 24h.
    const queuedStale = await seedConversion({
      status: "queued",
      expiresAt: new Date(NOW.getTime() + 23 * HOUR_MS),
      updatedAt: abandonedAt,
    });
    const processingStale = await seedConversion({ status: "processing", updatedAt: abandonedAt });

    // A pending link-extraction conversion (no media yet) is abandoned too.
    const extractionId = randomUUID();
    await createExtractionConversion(handle.db, {
      id: extractionId,
      sourceUrl: "https://x.com/u/status/1",
      sourcePlatform: "x",
      expiresAt: new Date(NOW.getTime() - HOUR_MS),
      now: new Date(NOW.getTime() - 25 * HOUR_MS),
    });
    await handle.db.update(conversions).set({ status: "queued" }).where(eq(conversions.id, extractionId));

    // Active processing job: not expired, not abandoned.
    const active = await seedConversion({
      status: "processing",
      expiresAt: new Date(NOW.getTime() + 3 * HOUR_MS),
      updatedAt: new Date(NOW.getTime() - HOUR_MS),
    });

    const { removed, queue } = recordingQueue();
    const summary = await runCleanup({
      db: handle.db,
      storage,
      queue,
      now: NOW,
      batchSize: 100,
      abandonedJobHours: 24,
      logger: () => undefined,
    });

    expect(summary.scannedConversions).toBe(4);
    expect(summary.cleanedConversions).toBe(4);
    expect(summary.expiredConversions).toBe(4);
    expect(summary.removedQueueJobs).toBe(4);
    expect(summary.failures).toBe(0);
    expect(summary.deletedObjects).toBe(6); // 2 objects for each of the 3 media conversions.

    expect(removed.sort()).toEqual([pendingExpired.id, queuedStale.id, processingStale.id, extractionId].sort());
    for (const id of [pendingExpired.id, queuedStale.id, processingStale.id, extractionId]) {
      const row = await getConversionById(handle.db, id);
      expect(row?.status, id).toBe("expired");
      expect(row?.assetsCleanedAt?.toISOString()).toBe(NOW.toISOString());
    }
    for (const key of [pendingExpired.sourceKey, queuedStale.sourceKey, processingStale.sourceKey]) {
      expect(await exists(key), key).toBe(false);
    }

    // The active conversion is untouched.
    const activeRow = await getConversionById(handle.db, active.id);
    expect(activeRow?.status).toBe("processing");
    expect(activeRow?.assetsCleanedAt).toBeNull();
    expect(await exists(active.sourceKey)).toBe(true);
    expect(await exists(active.intermediateKey)).toBe(true);
  });

  it("keeps a failed conversion's status when its temporary assets expire", async () => {
    const seeded = await seedConversion({ status: "failed" });
    const { removed, queue } = recordingQueue();

    const summary = await runCleanup({ db: handle.db, storage, queue, now: NOW, batchSize: 100, abandonedJobHours: 24, logger: () => undefined });

    expect(summary).toMatchObject({ cleanedConversions: 1, expiredConversions: 0, removedQueueJobs: 0, deletedObjects: 2 });
    expect(removed).toHaveLength(0);
    const row = await getConversionById(handle.db, seeded.id);
    expect(row?.status).toBe("failed");
    expect(row?.errorCode).toBe("CONVERSION_FAILED");
    expect(row?.assetsCleanedAt?.toISOString()).toBe(NOW.toISOString());
    expect(await exists(seeded.sourceKey)).toBe(false);
  });

  it("does not touch conversions before expires_at or before they are abandoned", async () => {
    const notExpired = await seedConversion({
      status: "failed",
      expiresAt: new Date(NOW.getTime() + HOUR_MS),
    });
    const queuedRecent = await seedConversion({
      status: "queued",
      expiresAt: new Date(NOW.getTime() + 23 * HOUR_MS),
      updatedAt: new Date(NOW.getTime() - 23 * HOUR_MS),
    });
    const completedFresh = await seedConversion({
      status: "completed",
      createdAt: new Date(NOW.getTime() - 2 * HOUR_MS),
      expiresAt: new Date(NOW.getTime() + 22 * HOUR_MS),
    });

    const summary = await runCleanup({ db: handle.db, storage, now: NOW, batchSize: 100, abandonedJobHours: 24, logger: () => undefined });

    expect(summary).toMatchObject({
      scannedConversions: 0,
      cleanedConversions: 0,
      expiredConversions: 0,
      deletedObjects: 0,
      orphanedObjectsDeleted: 0,
      failures: 0,
    });
    for (const seeded of [notExpired, queuedRecent, completedFresh]) {
      expect(await exists(seeded.sourceKey), seeded.id).toBe(true);
      const row = await getConversionById(handle.db, seeded.id);
      expect(row?.assetsCleanedAt, seeded.id).toBeNull();
    }
    expect(await exists(completedFresh.stickerKey)).toBe(true);
  });

  it("sweeps orphaned objects under conversions/ but never touches stickers/", async () => {
    // Active conversion: its objects must survive the sweep.
    const active = await seedConversion({
      status: "queued",
      expiresAt: new Date(NOW.getTime() + 23 * HOUR_MS),
      updatedAt: new Date(NOW.getTime() - HOUR_MS),
    });

    // Orphans: no row at all, a row that was deleted, a leftover of an
    // already-cleaned conversion and a malformed key under conversions/.
    const noRowId = randomUUID();
    const noRowKey = sourceObjectKey(noRowId, "gif");
    await put(noRowKey);

    const deleted = await seedConversion({ status: "failed", expiresAt: new Date(NOW.getTime() + 5 * HOUR_MS) });
    await handle.db.delete(conversions).where(eq(conversions.id, deleted.id));
    // Its source/intermediate keys are still in storage.

    const cleaned = await seedConversion({ status: "completed", expiresAt: new Date(NOW.getTime() + 5 * HOUR_MS) });
    await handle.db
      .update(conversions)
      .set({ assetsCleanedAt: new Date(NOW.getTime() - HOUR_MS) })
      .where(eq(conversions.id, cleaned.id));
    // Simulate a previous run that removed the main objects but left one behind.
    await storage.deleteObjects([cleaned.sourceKey, cleaned.intermediateKey]);
    const leftoverKey = intermediateObjectKey(cleaned.id, "leftover.webp");
    await put(leftoverKey);

    const malformedKey = "conversions/not-a-uuid/source/source.gif";
    await put(malformedKey);

    // A sticker object without a row must not be touched by this cleanup.
    const orphanStickerKey = stickerObjectKey(randomUUID());
    await put(orphanStickerKey);

    const summary = await runCleanup({ db: handle.db, storage, now: NOW, batchSize: 100, abandonedJobHours: 24, logger: () => undefined });

    expect(summary.orphanedObjectsDeleted).toBe(5);
    expect(summary.failures).toBe(0);
    for (const key of [noRowKey, deleted.sourceKey, deleted.intermediateKey, leftoverKey, malformedKey]) {
      expect(await exists(key), key).toBe(false);
    }
    expect(await exists(active.sourceKey)).toBe(true);
    expect(await exists(active.intermediateKey)).toBe(true);
    expect(await exists(orphanStickerKey)).toBe(true);
    expect(await exists(cleaned.stickerKey)).toBe(true);
  });

  it("drains database-driven expiry across runs when a batch is smaller than the backlog", async () => {
    const first = await seedConversion({ status: "failed" });
    const second = await seedConversion({ status: "failed" });
    const third = await seedConversion({ status: "failed" });

    const run1 = await runCleanup({ db: handle.db, storage, now: NOW, batchSize: 2, abandonedJobHours: 24, logger: () => undefined });
    expect(run1.scannedConversions).toBe(2);
    expect(run1.cleanedConversions).toBe(2);
    expect(run1.deletedObjects).toBe(4);
    // The third row was outside the batch; its objects are still past
    // expires_at, so the sweep removes them, but the row awaits the next batch.
    expect(run1.orphanedObjectsDeleted).toBe(2);

    const rowsAfterRun1 = await Promise.all([first.id, second.id, third.id].map((id) => getConversionById(handle.db, id)));
    expect(rowsAfterRun1.filter((row) => row?.assetsCleanedAt !== null)).toHaveLength(2);

    const run2 = await runCleanup({ db: handle.db, storage, now: NOW, batchSize: 2, abandonedJobHours: 24, logger: () => undefined });
    expect(run2.scannedConversions).toBe(1);
    expect(run2.cleanedConversions).toBe(1);
    expect(run2.deletedObjects).toBe(0);
    expect(run2.orphanedObjectsDeleted).toBe(0);
    expect((await getConversionById(handle.db, third.id))?.assetsCleanedAt?.toISOString()).toBe(NOW.toISOString());
  });

  it("counts storage failures without throwing and leaves failed rows for the next run", async () => {
    const boom = await seedConversion({ status: "failed" });
    const healthy = await seedConversion({ status: "failed" });
    const { entries, logger } = silentLogger();

    const failingStorage: ObjectStorage = {
      putObject: (input) => storage.putObject(input),
      getObject: (key) => storage.getObject(key),
      headObject: (key) => storage.headObject(key),
      deleteObject: (key) => storage.deleteObject(key),
      getSignedDownloadUrl: (key, options) => storage.getSignedDownloadUrl(key, options),
      listKeys: (prefix) => storage.listKeys(prefix),
      deleteObjects: async (keys) => {
        if (keys.some((key) => key.includes(boom.id))) throw new Error("simulated storage outage");
        await storage.deleteObjects(keys);
      },
    };

    const summary = await runCleanup({
      db: handle.db,
      storage: failingStorage,
      now: NOW,
      batchSize: 100,
      abandonedJobHours: 24,
      logger,
    });

    expect(summary.failures).toBe(2); // one in the DB-driven step, one in the sweep
    expect(summary.cleanedConversions).toBe(1);
    expect(summary.deletedObjects).toBe(2);
    expect(summary.orphanedObjectsDeleted).toBe(0);
    expect(entries.some((entry) => entry.event === "cleanup_conversion_failed" && entry.conversionId === boom.id)).toBe(true);

    expect((await getConversionById(handle.db, boom.id))?.assetsCleanedAt).toBeNull();
    expect(await exists(boom.sourceKey)).toBe(true);
    expect((await getConversionById(handle.db, healthy.id))?.assetsCleanedAt?.toISOString()).toBe(NOW.toISOString());
    expect(await exists(healthy.sourceKey)).toBe(false);
  });

  it("runs inside the scheduler and stops cleanly", async () => {
    await seedConversion({ status: "failed" });
    const { entries, logger } = silentLogger();
    const scheduler = startCleanupScheduler({
      db: handle.db,
      storage,
      intervalMs: 60 * 60 * 1000,
      runImmediately: false,
      batchSize: 10,
      abandonedJobHours: 24,
      logger,
    });
    try {
      const summary = await scheduler.runNow();
      expect(summary.cleanedConversions).toBe(1);
      // Coalesces with an in-flight pass instead of overlapping.
      const [a, b] = await Promise.all([scheduler.runNow(), scheduler.runNow()]);
      expect(a.cleanedConversions).toBe(0);
      expect(b.cleanedConversions).toBe(0);
    } finally {
      await scheduler.stop();
    }
    expect(entries.some((entry) => entry.event === "cleanup_run")).toBe(true);
  });
});
