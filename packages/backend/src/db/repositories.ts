import { and, eq, inArray, isNull, lte, notInArray, or, sql } from "drizzle-orm";
import type { ApiErrorCode, SourceFormat } from "@whatsapp-sticker/shared";
import type { Database } from "./client";
import { conversions, stickers, type ConversionRow, type StickerRow } from "./schema";

const COMPLETABLE_STATUSES = ["pending", "queued", "processing"] as const;

export interface CreateConversionInput {
  id: string;
  sourceUrl: string | null;
  sourcePlatform: string;
  sourceKey: string;
  sourceFormat: SourceFormat;
  originalSize: number;
  expiresAt: Date;
  now?: Date;
  /** Requested sticker length; omitted/null means the default 10 s. */
  trimToSeconds?: number | null;
}

/** Insert a new conversion row in `pending` state. */
export async function createConversion(db: Database, input: CreateConversionInput): Promise<ConversionRow> {
  const now = input.now ?? new Date();
  const [row] = await db
    .insert(conversions)
    .values({
      id: input.id,
      sourceUrl: input.sourceUrl,
      sourcePlatform: input.sourcePlatform,
      status: "pending",
      originalMediaUrl: input.sourceKey,
      outputMediaUrl: null,
      originalSize: input.originalSize,
      outputSize: null,
      duration: null,
      createdAt: now,
      updatedAt: now,
      expiresAt: input.expiresAt,
      sourceFormat: input.sourceFormat,
      errorCode: null,
      errorMessage: null,
      completedAt: null,
      assetsCleanedAt: null,
      trimToSeconds: input.trimToSeconds ?? null,
    })
    .returning();
  if (!row) throw new Error("Failed to insert conversion row");
  return row;
}

export interface CreateExtractionConversionInput {
  id: string;
  sourceUrl: string;
  sourcePlatform: string;
  expiresAt: Date;
  now?: Date;
}

/**
 * Insert a `pending` conversion for a pasted link. Media fields stay empty
 * until the extraction worker downloads the animation into storage.
 */
export async function createExtractionConversion(
  db: Database,
  input: CreateExtractionConversionInput,
): Promise<ConversionRow> {
  const now = input.now ?? new Date();
  const [row] = await db
    .insert(conversions)
    .values({
      id: input.id,
      sourceUrl: input.sourceUrl,
      sourcePlatform: input.sourcePlatform,
      status: "pending",
      originalMediaUrl: null,
      outputMediaUrl: null,
      originalSize: null,
      outputSize: null,
      duration: null,
      createdAt: now,
      updatedAt: now,
      expiresAt: input.expiresAt,
      sourceFormat: null,
      errorCode: null,
      errorMessage: null,
      completedAt: null,
      assetsCleanedAt: null,
    })
    .returning();
  if (!row) throw new Error("Failed to insert extraction conversion row");
  return row;
}

export interface RecordExtractedMediaInput {
  sourceKey: string;
  sourceFormat: SourceFormat;
  sourcePlatform: string;
  originalSize: number;
}

/**
 * Attach downloaded media to a pending extraction conversion and put it back
 * in `queued` so the conversion worker can pick it up. Returns null when the
 * conversion was deleted, expired or already moved on.
 */
export async function recordExtractedMedia(
  db: Database,
  id: string,
  input: RecordExtractedMediaInput,
  now: Date = new Date(),
): Promise<ConversionRow | null> {
  const [row] = await db
    .update(conversions)
    .set({
      originalMediaUrl: input.sourceKey,
      sourceFormat: input.sourceFormat,
      sourcePlatform: input.sourcePlatform,
      originalSize: input.originalSize,
      status: "queued",
      errorCode: null,
      errorMessage: null,
      updatedAt: now,
    })
    .where(and(eq(conversions.id, id), inArray(conversions.status, COMPLETABLE_STATUSES)))
    .returning();
  return row ?? null;
}

export async function getConversionById(db: Database, id: string): Promise<ConversionRow | null> {
  const [row] = await db.select().from(conversions).where(eq(conversions.id, id)).limit(1);
  return row ?? null;
}

/** Mark a pending conversion as queued (the API calls this after enqueueing). */
export async function markConversionQueued(
  db: Database,
  id: string,
  now: Date = new Date(),
): Promise<ConversionRow | null> {
  const [row] = await db
    .update(conversions)
    .set({ status: "queued", updatedAt: now })
    .where(and(eq(conversions.id, id), inArray(conversions.status, ["pending", "queued"])))
    .returning();
  return row ?? null;
}

export interface ClaimedExtractionJob {
  conversionId: string;
  url: string;
}

interface ClaimedExtractionRow {
  [key: string]: unknown;
  id: string;
  source_url: string | null;
}

/**
 * Postgres queue driver (`QUEUE_DRIVER=postgres`): atomically claim the oldest
 * `queued` conversion that still needs link extraction (it has a `source_url`
 * and no stored media yet) by moving it to `processing`.
 *
 * `FOR UPDATE SKIP LOCKED` makes concurrent worker pollers safe: each row is
 * handed to at most one of them. Returns null when nothing is waiting.
 */
export async function claimNextQueuedExtraction(
  db: Database,
  now: Date = new Date(),
): Promise<ClaimedExtractionJob | null> {
  const result = await db.execute<ClaimedExtractionRow>(sql`
    update ${conversions}
    set status = 'processing', updated_at = ${now}
    where id = (
      select id from ${conversions}
      where status = 'queued'
        and source_url is not null
        and original_media_url is null
        and (expires_at is null or expires_at > ${now})
      order by created_at asc
      for update skip locked
      limit 1
    )
    returning id, source_url
  `);
  const row = result.rows[0];
  if (!row || row.source_url === null) return null;
  return { conversionId: row.id, url: row.source_url };
}

export interface ClaimedConversionJob {
  conversionId: string;
  sourceKey: string;
  sourceFormat: SourceFormat;
  /** Null when the caller did not persist a requested length (default 10 s). */
  trimToSeconds: number | null;
}

interface ClaimedConversionRow {
  [key: string]: unknown;
  id: string;
  original_media_url: string | null;
  source_format: string | null;
  trim_to_seconds: number | null;
}

/**
 * Postgres queue driver (`QUEUE_DRIVER=postgres`): atomically claim the oldest
 * `queued` conversion that has stored media ready to encode (uploaded directly
 * or just extracted) by moving it to `processing`.
 *
 * Rows without `original_media_url` are waiting for extraction and are left
 * for {@link claimNextQueuedExtraction}. Returns null when nothing is waiting.
 */
export async function claimNextQueuedConversion(
  db: Database,
  now: Date = new Date(),
): Promise<ClaimedConversionJob | null> {
  const result = await db.execute<ClaimedConversionRow>(sql`
    update ${conversions}
    set status = 'processing', updated_at = ${now}
    where id = (
      select id from ${conversions}
      where status = 'queued'
        and original_media_url is not null
        and source_format is not null
        and (expires_at is null or expires_at > ${now})
      order by created_at asc
      for update skip locked
      limit 1
    )
    returning id, original_media_url, source_format, trim_to_seconds
  `);
  const row = result.rows[0];
  if (!row || row.original_media_url === null || row.source_format === null) return null;
  const trim = row.trim_to_seconds === null ? null : Number(row.trim_to_seconds);
  return {
    conversionId: row.id,
    sourceKey: row.original_media_url,
    sourceFormat: row.source_format as SourceFormat,
    trimToSeconds: trim !== null && Number.isFinite(trim) ? trim : null,
  };
}

/**
 * Claim a conversion for processing. Returns null when the row does not exist
 * or is already completed/failed/expired (e.g. a duplicate queue delivery).
 */
export async function markConversionProcessing(
  db: Database,
  id: string,
  now: Date = new Date(),
): Promise<ConversionRow | null> {
  const [row] = await db
    .update(conversions)
    .set({ status: "processing", updatedAt: now, errorCode: null, errorMessage: null })
    .where(and(eq(conversions.id, id), inArray(conversions.status, COMPLETABLE_STATUSES)))
    .returning();
  return row ?? null;
}

/** Put a conversion back in the queue after a retryable worker failure. */
export async function markConversionQueuedForRetry(
  db: Database,
  id: string,
  now: Date = new Date(),
): Promise<ConversionRow | null> {
  const [row] = await db
    .update(conversions)
    .set({ status: "queued", updatedAt: now, errorCode: null, errorMessage: null })
    .where(and(eq(conversions.id, id), inArray(conversions.status, ["processing", "queued"])))
    .returning();
  return row ?? null;
}

export interface ConversionFailure {
  code: ApiErrorCode;
  message: string;
}

/** Record a terminal failure. Never overwrites a completed or expired row. */
export async function markConversionFailed(
  db: Database,
  id: string,
  failure: ConversionFailure,
  now: Date = new Date(),
): Promise<ConversionRow | null> {
  const [row] = await db
    .update(conversions)
    .set({
      status: "failed",
      errorCode: failure.code,
      errorMessage: failure.message.slice(0, 500),
      updatedAt: now,
    })
    .where(and(eq(conversions.id, id), notInArray(conversions.status, ["completed", "expired"])))
    .returning();
  return row ?? null;
}

export interface CompleteConversionInput {
  stickerId: string;
  stickerKey: string;
  sizeBytes: number;
  width: number;
  height: number;
  durationSeconds: number;
  frameCount: number;
  hasAlpha: boolean;
}

/**
 * Atomically mark a conversion completed and upsert its sticker row. Returns
 * null when the conversion is not in a completable state (deleted, expired or
 * already completed), so late or duplicate queue deliveries cannot recreate a
 * deleted sticker.
 */
export async function completeConversion(
  db: Database,
  id: string,
  input: CompleteConversionInput,
  now: Date = new Date(),
): Promise<{ conversion: ConversionRow; sticker: StickerRow } | null> {
  return db.transaction(async (tx) => {
    const [conversion] = await tx
      .update(conversions)
      .set({
        status: "completed",
        outputMediaUrl: input.stickerKey,
        outputSize: input.sizeBytes,
        duration: input.durationSeconds,
        errorCode: null,
        errorMessage: null,
        updatedAt: now,
        completedAt: now,
      })
      .where(and(eq(conversions.id, id), inArray(conversions.status, COMPLETABLE_STATUSES)))
      .returning();
    if (!conversion) return null;

    const [sticker] = await tx
      .insert(stickers)
      .values({
        id: input.stickerId,
        conversionId: id,
        objectKey: input.stickerKey,
        sizeBytes: input.sizeBytes,
        width: input.width,
        height: input.height,
        durationSeconds: input.durationSeconds,
        frameCount: input.frameCount,
        hasAlpha: input.hasAlpha,
        createdAt: now,
      })
      .onConflictDoUpdate({
        target: stickers.id,
        set: {
          objectKey: input.stickerKey,
          sizeBytes: input.sizeBytes,
          width: input.width,
          height: input.height,
          durationSeconds: input.durationSeconds,
          frameCount: input.frameCount,
          hasAlpha: input.hasAlpha,
        },
      })
      .returning();
    if (!sticker) throw new Error("Failed to upsert sticker row");
    return { conversion, sticker };
  });
}

export async function getStickerById(db: Database, id: string): Promise<StickerRow | null> {
  const [row] = await db.select().from(stickers).where(eq(stickers.id, id)).limit(1);
  return row ?? null;
}

/** Find the sticker created for a conversion (at most one in the current flow). */
export async function getStickerByConversionId(db: Database, conversionId: string): Promise<StickerRow | null> {
  const [row] = await db.select().from(stickers).where(eq(stickers.conversionId, conversionId)).limit(1);
  return row ?? null;
}

export interface CleanupCandidateQuery {
  now: Date;
  /** In-flight rows (pending/queued/processing) not updated since this instant are abandoned. */
  abandonedBefore: Date;
  limit: number;
}

/**
 * Conversions whose temporary objects under `conversions/<id>/` are due for
 * deletion and have not been cleaned yet:
 * - `expires_at` has passed (any status; a completed sticker itself persists),
 * - status is `expired`, or
 * - the conversion is still pending/queued/processing and has been abandoned.
 */
export async function listConversionsNeedingAssetCleanup(
  db: Database,
  query: CleanupCandidateQuery,
): Promise<ConversionRow[]> {
  const limit = Math.max(1, Math.min(1000, Math.trunc(query.limit)));
  return db
    .select()
    .from(conversions)
    .where(
      and(
        isNull(conversions.assetsCleanedAt),
        or(
          lte(conversions.expiresAt, query.now),
          eq(conversions.status, "expired"),
          and(
            inArray(conversions.status, COMPLETABLE_STATUSES),
            lte(conversions.updatedAt, query.abandonedBefore),
          ),
        ),
      ),
    )
    .orderBy(sql`${conversions.expiresAt} asc nulls first`, conversions.createdAt)
    .limit(limit);
}

/**
 * Record that temporary objects were removed for a conversion. In-flight rows
 * (pending/queued/processing) that were abandoned become `expired`; completed,
 * failed and already-expired rows keep their status. Returns null if another
 * cleanup run already finalised the row.
 */
export async function markConversionAssetsCleaned(
  db: Database,
  id: string,
  now: Date = new Date(),
): Promise<ConversionRow | null> {
  const [row] = await db
    .update(conversions)
    .set({
      status: sql<ConversionRow["status"]>`case when ${conversions.status} in ('pending', 'queued', 'processing') then 'expired' else ${conversions.status} end`,
      assetsCleanedAt: now,
      updatedAt: now,
    })
    .where(and(eq(conversions.id, id), isNull(conversions.assetsCleanedAt)))
    .returning();
  return row ?? null;
}

/** Fetch conversions by id (used by the cleanup job's orphan sweep). */
export async function getConversionsByIds(db: Database, ids: readonly string[]): Promise<ConversionRow[]> {
  if (ids.length === 0) return [];
  return db.select().from(conversions).where(inArray(conversions.id, ids));
}

/**
 * Delete a sticker and its conversion row (the sticker FK cascades). Returns
 * the deleted sticker so the caller can remove the object from storage first.
 */
export async function deleteStickerAndConversion(db: Database, stickerId: string): Promise<StickerRow | null> {
  return db.transaction(async (tx) => {
    const [sticker] = await tx.select().from(stickers).where(eq(stickers.id, stickerId)).limit(1);
    if (!sticker) return null;
    await tx.delete(conversions).where(eq(conversions.id, sticker.conversionId));
    return sticker;
  });
}
