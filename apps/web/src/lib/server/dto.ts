import type { ConversionRow, StickerRow } from "@whatsapp-sticker/backend/db";
import {
  STICKER_SPEC,
  apiErrorCodeSchema,
  type ApiErrorCode,
  type ConversionDto,
  type ObjectStorage,
  type StickerDto,
} from "@whatsapp-sticker/shared";

export interface SignedUrlContext {
  storage: ObjectStorage;
  /** Lifetime applied to every signed media URL handed to clients. */
  ttlSeconds: number;
  now: Date;
}

async function signObjectKey(
  storage: ObjectStorage,
  key: string,
  ttlSeconds: number,
  downloadFilename?: string,
): Promise<string | null> {
  try {
    const signed = await storage.getSignedDownloadUrl(key, {
      expiresInSeconds: ttlSeconds,
      ...(downloadFilename !== undefined ? { downloadFilename } : {}),
    });
    return signed.url;
  } catch (error) {
    console.error("[api] failed to sign media URL:", error);
    return null;
  }
}

/**
 * Convert a database row into the public DTO.
 *
 * `original_media_url` / `output_media_url` in the database are private object
 * keys; the DTO swaps them for short-lived signed URLs. The source URL is
 * withheld once `expires_at` has passed (expired sources are not re-editable),
 * while a completed sticker stays available until deleted.
 */
export async function toConversionDto(row: ConversionRow, context: SignedUrlContext): Promise<ConversionDto> {
  const nowMs = context.now.getTime();

  let originalMediaUrl: string | null = null;
  if (row.originalMediaUrl && (row.expiresAt === null || row.expiresAt.getTime() > nowMs)) {
    originalMediaUrl = await signObjectKey(context.storage, row.originalMediaUrl, context.ttlSeconds);
  }

  let outputMediaUrl: string | null = null;
  if (row.status === "completed" && row.outputMediaUrl) {
    outputMediaUrl = await signObjectKey(context.storage, row.outputMediaUrl, context.ttlSeconds);
  }

  const parsedErrorCode = row.errorCode ? apiErrorCodeSchema.safeParse(row.errorCode) : null;
  const errorCode: ApiErrorCode | null = parsedErrorCode?.success ? parsedErrorCode.data : null;

  return {
    id: row.id,
    sourceUrl: row.sourceUrl,
    sourcePlatform: row.sourcePlatform,
    status: row.status,
    originalMediaUrl,
    outputMediaUrl,
    originalSize: row.originalSize,
    outputSize: row.outputSize,
    duration: row.duration,
    createdAt: row.createdAt.toISOString(),
    expiresAt: row.expiresAt ? row.expiresAt.toISOString() : null,
    errorCode,
    errorMessage: row.errorMessage,
  };
}

/** Sign the sticker's object key for a short-lived download URL. */
export async function signStickerUrl(
  storage: ObjectStorage,
  sticker: Pick<StickerRow, "id" | "objectKey">,
  ttlSeconds: number,
): Promise<string | null> {
  return signObjectKey(storage, sticker.objectKey, ttlSeconds, `whatsapp-sticker-${sticker.id.slice(0, 8)}.webp`);
}

/** Build the public sticker DTO. Stickers persist until deleted, so `expiresAt` is null. */
export function toStickerDto(sticker: StickerRow, signedUrl: string): StickerDto {
  return {
    id: sticker.id,
    conversionId: sticker.conversionId,
    url: signedUrl,
    size: sticker.sizeBytes,
    width: STICKER_SPEC.width,
    height: STICKER_SPEC.height,
    durationSeconds: sticker.durationSeconds,
    createdAt: sticker.createdAt.toISOString(),
    expiresAt: null,
  };
}
