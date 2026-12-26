import { connection } from "next/server";
import { parseExtractionEnabled } from "@whatsapp-sticker/backend/config";
import { jsonResponse } from "@/lib/server/http";

/**
 * `GET /api/capabilities` — public, cheap flags the UI needs before offering
 * options (currently only whether link extraction is switched on). It reads
 * only `EXTRACTION_ENABLED`, so it works even when the rest of the server
 * configuration (database, Redis, secrets) is incomplete and never touches
 * Redis or the database.
 */
export async function GET() {
  await connection();
  return jsonResponse({ extractionEnabled: parseExtractionEnabled(process.env) });
}
