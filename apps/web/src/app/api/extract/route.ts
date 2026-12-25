import { randomUUID } from "node:crypto";
import { connection, type NextRequest } from "next/server";
import {
  createExtractionConversion,
  markConversionFailed,
  markConversionQueued,
} from "@whatsapp-sticker/backend/db";
import {
  ExtractionError,
  parseExtractionUrl,
  platformForUrl,
  resolveSafeTarget,
} from "@whatsapp-sticker/backend/extraction";
import { createDeleteToken } from "@whatsapp-sticker/backend/security";
import { extractRequestSchema, type ExtractionJob } from "@whatsapp-sticker/shared";
import { toConversionDto } from "@/lib/server/dto";
import { errorResponse, handleRouteError, jsonResponse } from "@/lib/server/http";
import { enforceRateLimit } from "@/lib/server/rate-limit";
import { getServices } from "@/lib/server/services";

export const maxDuration = 30;

/**
 * `POST /api/extract` — start a conversion from a pasted link.
 *
 * Body: `{ "url": "https://…" }` (8–2048 characters, http/https only).
 *
 * Feature-flagged: returns 503 `EXTRACTION_DISABLED` unless
 * `EXTRACTION_ENABLED=true`. The route itself performs no download and no
 * page parsing: it validates the link (including DNS-based SSRF checks),
 * inserts a `pending` conversion, enqueues a job on the extraction queue and
 * returns 202 with the same shape as `/api/convert`. The worker container runs
 * the isolated extraction adapter and, on success, chains the normal
 * conversion job. Poll progress with `GET /api/jobs/:id`.
 */
export async function POST(request: NextRequest) {
  try {
    await connection();
    const { config, database, storage, extractionQueue, limiter } = await getServices();

    if (!config.extraction.enabled) {
      return errorResponse(503, "EXTRACTION_DISABLED", "Link extraction is disabled on this deployment");
    }

    let payload: unknown;
    try {
      payload = await request.json();
    } catch {
      return errorResponse(400, "INVALID_REQUEST", 'Expected a JSON body like { "url": "https://…" }');
    }
    const parsed = extractRequestSchema.safeParse(payload);
    if (!parsed.success) {
      return errorResponse(400, "INVALID_REQUEST", "The request is invalid", {
        issues: parsed.error.issues.map((issue) => ({ path: issue.path.join("."), message: issue.message })),
      });
    }

    // Static URL checks first: malformed or obviously internal links get a
    // 400 without consuming rate-limit quota or touching the network.
    let targetUrl: URL;
    try {
      targetUrl = parseExtractionUrl(parsed.data.url);
    } catch (error) {
      if (error instanceof ExtractionError) {
        return errorResponse(400, error.code, error.message);
      }
      throw error;
    }

    const limited = await enforceRateLimit(limiter, "extract", request, config.rateLimit.extract);
    if (!limited.ok) return limited.response;

    // DNS-based SSRF check before accepting the job. The worker repeats every
    // check (and re-validates after each redirect) when it actually fetches.
    try {
      await resolveSafeTarget(targetUrl);
    } catch (error) {
      if (error instanceof ExtractionError) {
        return errorResponse(400, error.code, error.message);
      }
      throw error;
    }

    const conversionId = randomUUID();
    const now = new Date();
    const expiresAt = new Date(now.getTime() + config.retention.temporaryAssetHours * 60 * 60 * 1000);
    const sourcePlatform = platformForUrl(targetUrl);

    let row;
    try {
      row = await createExtractionConversion(database.db, {
        id: conversionId,
        sourceUrl: targetUrl.toString(),
        sourcePlatform,
        expiresAt,
        now,
      });
    } catch (error) {
      console.error("[api] POST /api/extract: failed to create the conversion row:", error);
      return errorResponse(503, "INTERNAL_ERROR", "The extraction could not be created. Please try again.");
    }

    const job: ExtractionJob = { conversionId, url: targetUrl.toString() };
    try {
      await extractionQueue.enqueue(job);
    } catch (error) {
      console.error("[api] POST /api/extract: failed to enqueue the extraction job:", error);
      await markConversionFailed(
        database.db,
        conversionId,
        { code: "INTERNAL_ERROR", message: "The extraction queue is unavailable" },
        new Date(),
      ).catch(() => undefined);
      return errorResponse(503, "INTERNAL_ERROR", "The extraction queue is unavailable. Please try again shortly.");
    }

    const queued = await markConversionQueued(database.db, conversionId, new Date()).catch((error: unknown) => {
      console.error("[api] POST /api/extract: failed to mark the conversion queued:", error);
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
    return handleRouteError(error, "POST /api/extract");
  }
}
