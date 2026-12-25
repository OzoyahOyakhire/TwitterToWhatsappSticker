import { connection } from "next/server";
import { deleteStickerAndConversion, getStickerById } from "@whatsapp-sticker/backend/db";
import { DELETE_TOKEN_HEADER, verifyDeleteToken } from "@whatsapp-sticker/backend/security";
import { STICKER_SPEC, entityIdSchema } from "@whatsapp-sticker/shared";
import { signStickerUrl, toStickerDto } from "@/lib/server/dto";
import { errorResponse, handleRouteError, jsonResponse } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { getServices } from "@/lib/server/services";

function attachmentFilename(stickerId: string): string {
  return `whatsapp-sticker-${stickerId.slice(0, 8)}.webp`;
}

/**
 * `GET /api/stickers/:id`
 *
 * - default: JSON `StickerDto` whose `url` is a short-lived signed URL.
 * - `?download=1`: streams the WebP from private storage with an attachment
 *   `Content-Disposition`. Same-origin, so the Export page can both trigger a
 *   download and wrap the bytes in a `File` for the Web Share API.
 */
export async function GET(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await connection();
    const { id } = await context.params;
    if (!entityIdSchema.safeParse(id).success) {
      return errorResponse(400, "INVALID_REQUEST", "The sticker id is not valid");
    }

    const { config, database, storage, limiter } = await getServices();
    const limited = await enforceRateLimit(limiter, "read", request, config.rateLimit.read, {
      failOpenOnUnavailable: true,
    });
    if (!limited.ok) return limited.response;

    const sticker = await getStickerById(database.db, id);
    if (!sticker) {
      return errorResponse(404, "NOT_FOUND", "Sticker not found");
    }

    const url = new URL(request.url);
    if (url.searchParams.get("download") === "1") {
      let object;
      try {
        object = await storage.getObject(sticker.objectKey);
      } catch (error) {
        console.error("[api] GET /api/stickers/[id]: failed to read the sticker object:", error);
        return errorResponse(503, "STORAGE_ERROR", "The sticker could not be read from storage");
      }
      if (!object) {
        // Row exists but the object is gone: report it as missing rather than serving an empty file.
        return errorResponse(404, "NOT_FOUND", "Sticker not found");
      }
      const headers = new Headers({
        "Content-Type": STICKER_SPEC.contentType,
        "Content-Length": String(object.body.byteLength),
        "Content-Disposition": `attachment; filename="${attachmentFilename(sticker.id)}"`,
        "Cache-Control": "private, no-store",
        "X-Content-Type-Options": "nosniff",
      });
      return new Response(new Uint8Array(object.body), { status: 200, headers });
    }

    const signedUrl = await signStickerUrl(storage, sticker, config.security.signedUrlTtlSeconds);
    if (!signedUrl) {
      return errorResponse(500, "INTERNAL_ERROR", "The sticker URL could not be created");
    }
    return jsonResponse(toStickerDto(sticker, signedUrl));
  } catch (error) {
    return handleRouteError(error, "GET /api/stickers/[id]");
  }
}

/**
 * `DELETE /api/stickers/:id` — permanently delete a sticker.
 *
 * Requires the `x-sticker-delete-token` header returned by `POST /api/convert`.
 * The object is removed from storage first, then the sticker and conversion
 * rows are deleted so a failed storage delete never leaves a dangling row that
 * still looks downloadable.
 */
export async function DELETE(request: Request, context: { params: Promise<{ id: string }> }) {
  try {
    await connection();
    const { id } = await context.params;
    if (!entityIdSchema.safeParse(id).success) {
      return errorResponse(400, "INVALID_REQUEST", "The sticker id is not valid");
    }

    const { config, database, storage } = await getServices();
    const db = database.db;
    const sticker = await getStickerById(db, id);
    if (!sticker) {
      return errorResponse(404, "NOT_FOUND", "Sticker not found");
    }

    const token = request.headers.get(DELETE_TOKEN_HEADER);
    if (!verifyDeleteToken(id, token, config.security.deleteTokenSecret)) {
      return errorResponse(403, "FORBIDDEN", "A valid delete token is required to delete this sticker");
    }

    try {
      await storage.deleteObject(sticker.objectKey);
    } catch (error) {
      console.error("[api] DELETE /api/stickers/[id]: failed to delete the sticker object:", error);
      return errorResponse(503, "STORAGE_ERROR", "The sticker could not be deleted right now. Please try again.");
    }

    const deleted = await deleteStickerAndConversion(db, id);
    if (!deleted) {
      // A concurrent delete already removed the sticker.
      return errorResponse(404, "NOT_FOUND", "Sticker not found");
    }

    return jsonResponse({ deleted: true, id });
  } catch (error) {
    return handleRouteError(error, "DELETE /api/stickers/[id]");
  }
}
