import { randomUUID } from "node:crypto";
import { connection, type NextRequest } from "next/server";
import {
  createConversion,
  markConversionFailed,
  markConversionQueued,
} from "@whatsapp-sticker/backend/db";
import { createDeleteToken } from "@whatsapp-sticker/backend/security";
import {
  SOURCE_FORMAT_INFO,
  STICKER_SPEC,
  UPLOAD_LIMITS,
  detectSourceFormat,
  sourceObjectKey,
  type ConversionJob,
  type SourceFormat,
} from "@whatsapp-sticker/shared";
import { toConversionDto } from "@/lib/server/dto";
import { errorResponse, handleRouteError, jsonResponse } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { getServices } from "@/lib/server/services";

export const maxDuration = 30;

const MAX_UPLOAD_MB = Math.floor(UPLOAD_LIMITS.maxSourceBytes / (1024 * 1024));

/**
 * `POST /api/convert` — direct animation upload.
 *
 * Multipart form fields:
 * - `file` (required): animated GIF, APNG, WebM or MP4, at most 25 MiB.
 * - `trimToSeconds` (optional): sticker length, `(0, 10]`, defaults to 10.
 *
 * The route only sniffs the file, stores the source in private object storage,
 * inserts a `pending` conversion, enqueues the worker job and returns 202.
 * All FFmpeg work happens in the separate worker container.
 */
export async function POST(request: NextRequest) {
  try {
    await connection();
    const { config, database, storage, queue, limiter } = await getServices();
    const db = database.db;

    // Protect upload throughput: every request counts, including invalid ones.
    const limited = await enforceRateLimit(limiter, "convert", request, config.rateLimit.convert);
    if (!limited.ok) return limited.response;

    let form: FormData;
    try {
      form = await request.formData();
    } catch {
      return errorResponse(400, "INVALID_REQUEST", "Expected a multipart/form-data upload");
    }

    const file = form.get("file");
    if (!(file instanceof File)) {
      return errorResponse(400, "INVALID_REQUEST", 'The "file" form field is required');
    }
    if (file.size === 0) {
      return errorResponse(400, "INVALID_REQUEST", "The uploaded file is empty");
    }
    if (file.size > UPLOAD_LIMITS.maxSourceBytes) {
      return errorResponse(413, "FILE_TOO_LARGE", `The file exceeds the ${MAX_UPLOAD_MB} MB upload limit`, {
        sizeBytes: file.size,
        maxBytes: UPLOAD_LIMITS.maxSourceBytes,
      });
    }

    let trimToSeconds: number = STICKER_SPEC.maxDurationSeconds;
    const trimField = form.get("trimToSeconds");
    if (trimField !== null) {
      if (typeof trimField !== "string" || trimField.trim() === "") {
        return errorResponse(400, "INVALID_REQUEST", "trimToSeconds must be a number");
      }
      const parsedTrim = Number(trimField);
      if (!Number.isFinite(parsedTrim) || parsedTrim <= 0 || parsedTrim > STICKER_SPEC.maxDurationSeconds) {
        return errorResponse(
          400,
          "INVALID_REQUEST",
          `trimToSeconds must be greater than 0 and at most ${STICKER_SPEC.maxDurationSeconds}`,
        );
      }
      trimToSeconds = parsedTrim;
    }

    let bytes: Uint8Array;
    try {
      bytes = new Uint8Array(await file.arrayBuffer());
    } catch {
      return errorResponse(400, "INVALID_REQUEST", "The uploaded file could not be read");
    }
    if (bytes.byteLength === 0) {
      return errorResponse(400, "INVALID_REQUEST", "The uploaded file is empty");
    }
    if (bytes.byteLength > UPLOAD_LIMITS.maxSourceBytes) {
      return errorResponse(413, "FILE_TOO_LARGE", `The file exceeds the ${MAX_UPLOAD_MB} MB upload limit`, {
        sizeBytes: bytes.byteLength,
        maxBytes: UPLOAD_LIMITS.maxSourceBytes,
      });
    }

    // Classify by leading bytes; the client-provided MIME type and filename are ignored.
    const format: SourceFormat | null = detectSourceFormat(bytes);
    if (format === null) {
      return errorResponse(
        415,
        "UNSUPPORTED_FORMAT",
        "Upload an animated GIF, APNG, WebM or MP4 file",
      );
    }

    const conversionId = randomUUID();
    const sourceKey = sourceObjectKey(conversionId, SOURCE_FORMAT_INFO[format].extension);
    const now = new Date();
    const expiresAt = new Date(now.getTime() + config.retention.temporaryAssetHours * 60 * 60 * 1000);

    try {
      await storage.putObject({
        key: sourceKey,
        body: bytes,
        contentType: SOURCE_FORMAT_INFO[format].mimeTypes[0] ?? "application/octet-stream",
        cacheControl: "private, no-store",
        metadata: { conversionId },
      });
    } catch (error) {
      console.error("[api] POST /api/convert: failed to store the uploaded source:", error);
      return errorResponse(503, "STORAGE_ERROR", "The upload could not be stored. Please try again.");
    }

    let row;
    try {
      row = await createConversion(db, {
        id: conversionId,
        sourceUrl: null,
        sourcePlatform: "upload",
        sourceKey,
        sourceFormat: format,
        originalSize: bytes.byteLength,
        expiresAt,
        now,
        trimToSeconds,
      });
    } catch (error) {
      console.error("[api] POST /api/convert: failed to create the conversion row:", error);
      // Don't leave a temporary source object without a database row behind.
      await storage.deleteObject(sourceKey).catch(() => undefined);
      return errorResponse(503, "INTERNAL_ERROR", "The conversion could not be created. Please try again.");
    }

    const job: ConversionJob = { conversionId, sourceKey, sourceFormat: format, trimToSeconds };
    try {
      await queue.enqueue(job);
    } catch (error) {
      console.error("[api] POST /api/convert: failed to enqueue the conversion job:", error);
      await markConversionFailed(
        db,
        conversionId,
        { code: "INTERNAL_ERROR", message: "The conversion queue is unavailable" },
        new Date(),
      ).catch(() => undefined);
      return errorResponse(503, "INTERNAL_ERROR", "The conversion queue is unavailable. Please try again shortly.");
    }

    const queued = await markConversionQueued(db, conversionId, new Date()).catch((error: unknown) => {
      console.error("[api] POST /api/convert: failed to mark the conversion queued:", error);
      return null;
    });
    const currentRow = queued ?? row;

    // The delete token is derived, not stored, and is only ever returned here.
    const deleteToken = createDeleteToken(currentRow.id, config.security.deleteTokenSecret);
    const conversion = await toConversionDto(currentRow, {
      storage,
      ttlSeconds: config.security.signedUrlTtlSeconds,
      now: new Date(),
    });

    return jsonResponse({ conversion, deleteToken }, 202);
  } catch (error) {
    return handleRouteError(error, "POST /api/convert");
  }
}
