import { connection } from "next/server";
import { ConfigError, loadServerConfig } from "@whatsapp-sticker/backend/config";
import { jsonResponse } from "@/lib/server/http";

/**
 * `GET /api/capabilities` — public, cheap flags the UI needs before offering
 * options (currently only whether link extraction is switched on). Reads
 * config directly so it never depends on Redis or the database.
 */
export async function GET() {
  await connection();
  let extractionEnabled = false;
  try {
    extractionEnabled = loadServerConfig(process.env).extraction.enabled;
  } catch (error) {
    if (!(error instanceof ConfigError)) console.error("[api] GET /api/capabilities failed:", error);
  }
  return jsonResponse({ extractionEnabled });
}
