import { connection } from "next/server";
import { verifyLocalSignedUrl } from "@whatsapp-sticker/shared";
import { errorResponse, handleRouteError } from "@/lib/server/http";
import { getServices } from "@/lib/server/services";

/**
 * Development-only file server for `LocalObjectStorage` signed URLs.
 *
 * Mirrors what R2 presigned URLs do in production: validates the HMAC
 * signature and expiry, then streams the object from the local bucket
 * directory. In production (`STORAGE_DRIVER=r2`) this route always 404s.
 */
export async function GET(request: Request, context: { params: Promise<{ key: string[] }> }) {
  try {
    await connection();
    const { config, storage } = await getServices();
    if (config.storage.driver !== "local") {
      return errorResponse(404, "NOT_FOUND", "Not found");
    }

    const { key: segments } = await context.params;
    const key = (segments ?? []).join("/");
    const url = new URL(request.url);
    const expiresRaw = url.searchParams.get("expires") ?? "";
    const signature = url.searchParams.get("signature") ?? "";
    const filename = url.searchParams.get("filename") ?? undefined;

    if (!/^\d+$/.test(expiresRaw)) {
      return errorResponse(403, "FORBIDDEN", "Invalid signed URL");
    }
    const expires = Number(expiresRaw);
    if (!Number.isSafeInteger(expires)) {
      return errorResponse(403, "FORBIDDEN", "Invalid signed URL");
    }

    const verdict = verifyLocalSignedUrl({
      key,
      expires,
      signature,
      ...(filename !== undefined ? { filename } : {}),
      secret: config.storage.signingSecret,
      now: new Date(),
    });
    if (!verdict.valid) {
      if (verdict.reason === "expired") {
        return errorResponse(410, "EXPIRED", "This download link has expired");
      }
      return errorResponse(403, "FORBIDDEN", "Invalid signed URL");
    }

    let object;
    try {
      object = await storage.getObject(key);
    } catch (error) {
      console.error("[api] GET /api/local-storage: failed to read object:", error);
      return errorResponse(503, "STORAGE_ERROR", "The file could not be read from storage");
    }
    if (!object) {
      return errorResponse(404, "NOT_FOUND", "File not found");
    }

    const headers = new Headers({
      "Content-Type": object.contentType || "application/octet-stream",
      "Content-Length": String(object.body.byteLength),
      "Cache-Control": "private, no-store",
      "X-Content-Type-Options": "nosniff",
    });
    if (filename) {
      const safeName = filename.replace(/[^A-Za-z0-9._-]/g, "_").slice(0, 150) || "download";
      headers.set("Content-Disposition", `attachment; filename="${safeName}"`);
    }
    return new Response(new Uint8Array(object.body), { status: 200, headers });
  } catch (error) {
    return handleRouteError(error, "GET /api/local-storage/[...key]");
  }
}
