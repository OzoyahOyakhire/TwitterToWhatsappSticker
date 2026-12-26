import { randomUUID } from "node:crypto";
import { eq } from "drizzle-orm";
import { afterAll, beforeAll, beforeEach, describe, expect, it } from "vitest";
import { createDatabase, type DatabaseHandle } from "./client";
import { runMigrations } from "./migrate";
import {
  claimNextQueuedConversion,
  claimNextQueuedExtraction,
  completeConversion,
  createConversion,
  createExtractionConversion,
  deleteStickerAndConversion,
  getConversionById,
  getConversionsByIds,
  getStickerByConversionId,
  getStickerById,
  listConversionsNeedingAssetCleanup,
  markConversionAssetsCleaned,
  markConversionFailed,
  markConversionProcessing,
  markConversionQueued,
  markConversionQueuedForRetry,
  recordExtractedMedia,
} from "./repositories";
import { conversions, stickers } from "./schema";

const TEST_DATABASE_URL = process.env.TEST_DATABASE_URL;

/**
 * Integration tests against a real PostgreSQL instance. They are skipped
 * unless TEST_DATABASE_URL points at a disposable database.
 */
describe.skipIf(!TEST_DATABASE_URL)("database repositories", () => {
  let handle: DatabaseHandle;

  beforeAll(async () => {
    handle = createDatabase(TEST_DATABASE_URL as string, { max: 4 });
    await runMigrations(handle.db);
  });

  afterAll(async () => {
    await handle?.close();
  });

  beforeEach(async () => {
    await handle.db.delete(conversions);
  });

  function newConversionInput(id: string = randomUUID()) {
    const now = new Date("2026-03-01T10:00:00.000Z");
    return {
      id,
      sourceUrl: null,
      sourcePlatform: "upload",
      sourceKey: `conversions/${id}/source/source.mp4`,
      sourceFormat: "mp4" as const,
      originalSize: 1_234_567,
      expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      now,
    };
  }

  function completedStickerInput(conversionId: string) {
    return {
      stickerId: conversionId,
      stickerKey: `stickers/${conversionId}/sticker.webp`,
      sizeBytes: 456_789,
      width: 512,
      height: 512,
      durationSeconds: 9.999,
      frameCount: 120,
      hasAlpha: true,
    };
  }

  it("creates a pending conversion with the contract columns populated", async () => {
    const input = newConversionInput();
    const row = await createConversion(handle.db, input);

    expect(row).toMatchObject({
      id: input.id,
      sourceUrl: null,
      sourcePlatform: "upload",
      status: "pending",
      originalMediaUrl: input.sourceKey,
      outputMediaUrl: null,
      originalSize: 1_234_567,
      outputSize: null,
      duration: null,
      sourceFormat: "mp4",
      errorCode: null,
      errorMessage: null,
      completedAt: null,
    });
    expect(row.createdAt.toISOString()).toBe("2026-03-01T10:00:00.000Z");
    expect(row.expiresAt?.toISOString()).toBe(input.expiresAt.toISOString());
    expect(await getConversionById(handle.db, input.id)).toEqual(row);
    expect(await getConversionById(handle.db, randomUUID())).toBeNull();
  });

  it("walks pending → queued → processing and rejects duplicate claims", async () => {
    const { id } = await createConversion(handle.db, newConversionInput());

    const queued = await markConversionQueued(handle.db, id);
    expect(queued?.status).toBe("queued");

    const processing = await markConversionProcessing(handle.db, id);
    expect(processing?.status).toBe("processing");

    // A second worker claiming the same job would still be allowed while
    // processing (retries), but completing it ends the claim window.
    const completed = await completeConversion(handle.db, id, completedStickerInput(id));
    expect(completed?.conversion.status).toBe("completed");
    expect(completed?.sticker.id).toBe(id);

    expect(await markConversionProcessing(handle.db, id)).toBeNull();
    expect(await completeConversion(handle.db, id, completedStickerInput(id))).toBeNull();
  });

  it("completes a conversion atomically and upserts its sticker idempotently", async () => {
    const { id } = await createConversion(handle.db, newConversionInput());
    await markConversionQueued(handle.db, id);
    await markConversionProcessing(handle.db, id);

    const now = new Date("2026-03-01T11:00:00.000Z");
    const result = await completeConversion(handle.db, id, completedStickerInput(id), now);
    expect(result).not.toBeNull();
    expect(result?.conversion).toMatchObject({
      status: "completed",
      outputMediaUrl: `stickers/${id}/sticker.webp`,
      outputSize: 456_789,
      duration: 9.999,
      errorCode: null,
      errorMessage: null,
    });
    expect(result?.conversion.completedAt?.toISOString()).toBe(now.toISOString());
    expect(result?.sticker).toMatchObject({
      id,
      conversionId: id,
      objectKey: `stickers/${id}/sticker.webp`,
      sizeBytes: 456_789,
      width: 512,
      height: 512,
      durationSeconds: 9.999,
      frameCount: 120,
      hasAlpha: true,
    });

    expect(await getStickerById(handle.db, id)).toEqual(result?.sticker);
    expect(await getStickerByConversionId(handle.db, id)).toEqual(result?.sticker);
    expect(await getStickerById(handle.db, randomUUID())).toBeNull();

    // A conversion that is already completed cannot be failed or completed again.
    expect(await markConversionFailed(handle.db, id, { code: "CONVERSION_FAILED", message: "late" })).toBeNull();
    expect(await markConversionQueuedForRetry(handle.db, id)).toBeNull();
    expect(await handle.db.select().from(stickers)).toHaveLength(1);
  });

  it("records terminal failures without touching completed or expired rows", async () => {
    const { id } = await createConversion(handle.db, newConversionInput());
    await markConversionProcessing(handle.db, id);

    const failed = await markConversionFailed(handle.db, id, {
      code: "STICKER_TOO_LARGE",
      message: "The sticker could not be compressed below the size limit",
    });
    expect(failed).toMatchObject({ status: "failed", errorCode: "STICKER_TOO_LARGE" });
    expect(failed?.errorMessage).toContain("could not be compressed");

    // Failed rows are not reclaimable by a duplicate delivery.
    expect(await markConversionProcessing(handle.db, id)).toBeNull();
    expect(await completeConversion(handle.db, id, completedStickerInput(id))).toBeNull();

    const expiredId = randomUUID();
    await createConversion(handle.db, newConversionInput(expiredId));
    await handle.db.update(conversions).set({ status: "expired" }).where(eq(conversions.id, expiredId));
    expect(await markConversionFailed(handle.db, expiredId, { code: "INTERNAL_ERROR", message: "x" })).toBeNull();
  });

  it("returns a retryable failure to queued and clears stale error fields", async () => {
    const { id } = await createConversion(handle.db, newConversionInput());
    await markConversionProcessing(handle.db, id);
    await markConversionFailed(handle.db, id, { code: "STORAGE_ERROR", message: "temporary" });
    // Failed rows cannot be requeued; only a processing row can go back to queued.
    expect(await markConversionQueuedForRetry(handle.db, id)).toBeNull();

    const retryId = randomUUID();
    await createConversion(handle.db, newConversionInput(retryId));
    await markConversionProcessing(handle.db, retryId);
    const requeued = await markConversionQueuedForRetry(handle.db, retryId);
    expect(requeued).toMatchObject({ status: "queued", errorCode: null, errorMessage: null });
  });

  it("deletes a sticker together with its conversion row", async () => {
    const { id } = await createConversion(handle.db, newConversionInput());
    await completeConversion(handle.db, id, completedStickerInput(id));

    const deleted = await deleteStickerAndConversion(handle.db, id);
    expect(deleted?.id).toBe(id);
    expect(await getStickerById(handle.db, id)).toBeNull();
    expect(await getConversionById(handle.db, id)).toBeNull();
    expect(await deleteStickerAndConversion(handle.db, id)).toBeNull();
  });

  it("creates an extraction conversion and attaches extracted media atomically", async () => {
    const id = randomUUID();
    const now = new Date("2026-03-01T10:00:00.000Z");
    const created = await createExtractionConversion(handle.db, {
      id,
      sourceUrl: "https://x.com/user/status/123456789",
      sourcePlatform: "x",
      expiresAt: new Date(now.getTime() + 24 * 60 * 60 * 1000),
      now,
    });
    expect(created).toMatchObject({
      id,
      sourceUrl: "https://x.com/user/status/123456789",
      sourcePlatform: "x",
      status: "pending",
      originalMediaUrl: null,
      sourceFormat: null,
      originalSize: null,
      outputMediaUrl: null,
      assetsCleanedAt: null,
    });

    await markConversionQueued(handle.db, id, now);
    await markConversionProcessing(handle.db, id, now);

    const sourceKey = `conversions/${id}/source/source.mp4`;
    const extracted = await recordExtractedMedia(
      handle.db,
      id,
      { sourceKey, sourceFormat: "mp4", sourcePlatform: "x", originalSize: 4242 },
      new Date("2026-03-01T10:00:05.000Z"),
    );
    expect(extracted).toMatchObject({
      status: "queued",
      originalMediaUrl: sourceKey,
      sourceFormat: "mp4",
      sourcePlatform: "x",
      originalSize: 4242,
    });

    // The conversion worker can now claim the row and complete it as usual.
    await markConversionProcessing(handle.db, id);
    const completed = await completeConversion(handle.db, id, completedStickerInput(id));
    expect(completed?.conversion.status).toBe("completed");

    // Terminal rows reject late media attachment (e.g. a duplicate extraction delivery).
    expect(
      await recordExtractedMedia(handle.db, id, { sourceKey, sourceFormat: "mp4", sourcePlatform: "x", originalSize: 1 }),
    ).toBeNull();
  });

  it("lists cleanup candidates in expiry order and finalises them idempotently", async () => {
    const now = new Date("2026-06-01T12:00:00.000Z");
    const hour = 60 * 60 * 1000;
    const expiredId = randomUUID();
    const abandonedId = randomUUID();
    const activeId = randomUUID();

    await createConversion(handle.db, {
      ...newConversionInput(expiredId),
      expiresAt: new Date(now.getTime() - 2 * hour),
      now: new Date(now.getTime() - 26 * hour),
    });
    await markConversionFailed(handle.db, expiredId, { code: "CONVERSION_FAILED", message: "x" }, new Date(now.getTime() - 26 * hour));

    await createConversion(handle.db, {
      ...newConversionInput(abandonedId),
      expiresAt: new Date(now.getTime() + 20 * hour),
      now: new Date(now.getTime() - 25 * hour),
    });
    await handle.db
      .update(conversions)
      .set({ status: "processing", updatedAt: new Date(now.getTime() - 25 * hour) })
      .where(eq(conversions.id, abandonedId));

    await createConversion(handle.db, {
      ...newConversionInput(activeId),
      expiresAt: new Date(now.getTime() + 20 * hour),
      now: new Date(now.getTime() - hour),
    });
    await handle.db.update(conversions).set({ status: "queued" }).where(eq(conversions.id, activeId));

    const candidates = await listConversionsNeedingAssetCleanup(handle.db, {
      now,
      abandonedBefore: new Date(now.getTime() - 24 * hour),
      limit: 10,
    });
    expect(candidates.map((row) => row.id)).toEqual([expiredId, abandonedId]);

    // Batch limit is honoured.
    const limited = await listConversionsNeedingAssetCleanup(handle.db, {
      now,
      abandonedBefore: new Date(now.getTime() - 24 * hour),
      limit: 1,
    });
    expect(limited.map((row) => row.id)).toEqual([expiredId]);

    // Expired row keeps `failed`; in-flight row becomes `expired`.
    const cleanedExpired = await markConversionAssetsCleaned(handle.db, expiredId, now);
    expect(cleanedExpired).toMatchObject({ status: "failed", assetsCleanedAt: now });
    const cleanedAbandoned = await markConversionAssetsCleaned(handle.db, abandonedId, now);
    expect(cleanedAbandoned).toMatchObject({ status: "expired", assetsCleanedAt: now });
    // Idempotent: a second cleanup claim returns null and leaves the row alone.
    expect(await markConversionAssetsCleaned(handle.db, expiredId, now)).toBeNull();

    const remaining = await listConversionsNeedingAssetCleanup(handle.db, {
      now,
      abandonedBefore: new Date(now.getTime() - 24 * hour),
      limit: 10,
    });
    expect(remaining).toHaveLength(0);

    const fetched = await getConversionsByIds(handle.db, [expiredId, abandonedId, randomUUID()]);
    expect(fetched.map((row) => row.id).sort()).toEqual([expiredId, abandonedId].sort());
    expect(await getConversionsByIds(handle.db, [])).toEqual([]);
  });

  it("keeps a conversion with an expired temporary source readable while the sticker persists", async () => {
    const { id } = await createConversion(handle.db, newConversionInput());
    await completeConversion(handle.db, id, completedStickerInput(id));
    await handle.db
      .update(conversions)
      .set({ expiresAt: new Date("2020-01-01T00:00:00.000Z") })
      .where(eq(conversions.id, id));

    const row = await getConversionById(handle.db, id);
    expect(row?.status).toBe("completed");
    expect(row?.expiresAt?.getUTCFullYear()).toBe(2020);
    expect(await getStickerByConversionId(handle.db, id)).not.toBeNull();
  });

  describe("Postgres queue claims (QUEUE_DRIVER=postgres)", () => {
    const now = new Date("2026-03-01T12:00:00.000Z");

    async function createQueuedExtraction(id: string, createdAt: Date, overrides: { expiresAt?: Date; url?: string } = {}) {
      await createExtractionConversion(handle.db, {
        id,
        sourceUrl: overrides.url ?? `https://example.com/${id}.gif`,
        sourcePlatform: "direct",
        expiresAt: overrides.expiresAt ?? new Date(now.getTime() + 60 * 60 * 1000),
        now: createdAt,
      });
      await handle.db.update(conversions).set({ status: "queued" }).where(eq(conversions.id, id));
      return id;
    }

    async function createQueuedUpload(id: string, createdAt: Date, overrides: { expiresAt?: Date; trimToSeconds?: number } = {}) {
      await createConversion(handle.db, {
        ...newConversionInput(id),
        now: createdAt,
        expiresAt: overrides.expiresAt ?? new Date(now.getTime() + 60 * 60 * 1000),
        ...(overrides.trimToSeconds !== undefined ? { trimToSeconds: overrides.trimToSeconds } : {}),
      });
      await handle.db.update(conversions).set({ status: "queued" }).where(eq(conversions.id, id));
      return id;
    }

    it("persists trimToSeconds on upload conversions", async () => {
      const id = randomUUID();
      await createQueuedUpload(id, new Date(now.getTime() - 1_000), { trimToSeconds: 3.5 });
      const row = await getConversionById(handle.db, id);
      expect(row?.trimToSeconds).toBe(3.5);
      const claimed = await claimNextQueuedConversion(handle.db, now);
      expect(claimed).toEqual({
        conversionId: id,
        sourceKey: `conversions/${id}/source/source.mp4`,
        sourceFormat: "mp4",
        trimToSeconds: 3.5,
      });
      // The claim moved the row to processing, so it is not handed out twice.
      expect(await claimNextQueuedConversion(handle.db, now)).toBeNull();
      expect((await getConversionById(handle.db, id))?.status).toBe("processing");
    });

    it("claims the oldest queued extraction first and skips expired, pending or media-bearing rows", async () => {
      const older = await createQueuedExtraction(randomUUID(), new Date(now.getTime() - 20_000));
      const newer = await createQueuedExtraction(randomUUID(), new Date(now.getTime() - 10_000));
      // Still pending (the API has not finished queueing it yet): not claimable.
      const pendingId = randomUUID();
      await createExtractionConversion(handle.db, {
        id: pendingId,
        sourceUrl: "https://example.com/pending.gif",
        sourcePlatform: "direct",
        expiresAt: new Date(now.getTime() + 60 * 60 * 1000),
        now: new Date(now.getTime() - 30_000),
      });
      // Already past expires_at.
      await createQueuedExtraction(randomUUID(), new Date(now.getTime() - 40_000), {
        expiresAt: new Date(now.getTime() - 1_000),
      });
      // Upload with media attached: conversion work, not extraction work.
      const uploadId = await createQueuedUpload(randomUUID(), new Date(now.getTime() - 50_000));

      const first = await claimNextQueuedExtraction(handle.db, now);
      expect(first).toEqual({ conversionId: older, url: `https://example.com/${older}.gif` });
      const second = await claimNextQueuedExtraction(handle.db, now);
      expect(second).toEqual({ conversionId: newer, url: `https://example.com/${newer}.gif` });
      expect(await claimNextQueuedExtraction(handle.db, now)).toBeNull();

      // Extraction claims never pick conversion work; conversion claims pick the upload.
      const conversion = await claimNextQueuedConversion(handle.db, now);
      expect(conversion).toMatchObject({ conversionId: uploadId, trimToSeconds: null });
      expect(await claimNextQueuedConversion(handle.db, now)).toBeNull();
    });

    it("hands an extracted conversion to the conversion claimer after recordExtractedMedia", async () => {
      const id = await createQueuedExtraction(randomUUID(), new Date(now.getTime() - 5_000));
      const claimed = await claimNextQueuedExtraction(handle.db, now);
      expect(claimed?.conversionId).toBe(id);

      const recorded = await recordExtractedMedia(
        handle.db,
        id,
        {
          sourceKey: `conversions/${id}/source/source.webp.gif`,
          sourceFormat: "gif",
          sourcePlatform: "direct",
          originalSize: 2_048,
        },
        new Date(now.getTime() + 1_000),
      );
      expect(recorded?.status).toBe("queued");
      expect(await claimNextQueuedExtraction(handle.db, now)).toBeNull();

      const conversion = await claimNextQueuedConversion(handle.db, new Date(now.getTime() + 2_000));
      expect(conversion).toEqual({
        conversionId: id,
        sourceKey: `conversions/${id}/source/source.webp.gif`,
        sourceFormat: "gif",
        trimToSeconds: null,
      });
    });
  });
});
