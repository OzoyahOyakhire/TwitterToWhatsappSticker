import { connection } from "next/server";
import { getConversionById, getStickerByConversionId } from "@whatsapp-sticker/backend/db";
import { entityIdSchema, type StickerDto } from "@whatsapp-sticker/shared";
import { signStickerUrl, toConversionDto, toStickerDto } from "@/lib/server/dto";
import { errorResponse, handleRouteError, jsonResponse } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { getServices } from "@/lib/server/services";

/**
 * `GET /api/jobs/:id` — poll a conversion.
 *
 * Returns `{ conversion, sticker }`. `sticker` is non-null only after the
 * conversion completed, and all media URLs are short-lived signed URLs.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await connection();
    const { id } = await context.params;
    if (!entityIdSchema.safeParse(id).success) {
      return errorResponse(400, "INVALID_REQUEST", "The conversion id is not valid");
    }

    const { config, database, storage, limiter } = await getServices();
    const limited = await enforceRateLimit(limiter, "read", request, config.rateLimit.read, {
      failOpenOnUnavailable: true,
    });
    if (!limited.ok) return limited.response;

    const row = await getConversionById(database.db, id);
    if (!row) {
      return errorResponse(404, "NOT_FOUND", "Conversion job not found");
    }

    const conversion = await toConversionDto(row, {
      storage,
      ttlSeconds: config.security.signedUrlTtlSeconds,
      now: new Date(),
    });

    let sticker: StickerDto | null = null;
    if (row.status === "completed") {
      const stickerRow = await getStickerByConversionId(database.db, row.id);
      if (stickerRow) {
        const signedUrl = await signStickerUrl(storage, stickerRow, config.security.signedUrlTtlSeconds);
        if (signedUrl) sticker = toStickerDto(stickerRow, signedUrl);
      }
    }

    return jsonResponse({ conversion, sticker });
  } catch (error) {
    return handleRouteError(error, "GET /api/jobs/[id]");
  }
}
