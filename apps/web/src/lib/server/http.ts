import { NextResponse } from "next/server";
import { ConfigError } from "@whatsapp-sticker/backend/config";
import type { ApiErrorCode } from "@whatsapp-sticker/shared";

const NO_STORE = { "Cache-Control": "no-store" } as const;

/** Build a JSON error response matching the shared `apiErrorSchema`. */
export function errorResponse(
  status: number,
  code: ApiErrorCode,
  message: string,
  details?: Record<string, unknown>,
  headers?: Record<string, string>,
): NextResponse {
  return NextResponse.json(
    { error: { code, message, ...(details !== undefined ? { details } : {}) } },
    { status, headers: { ...NO_STORE, ...(headers ?? {}) } },
  );
}

export function jsonResponse(body: unknown, status = 200): NextResponse {
  return NextResponse.json(body, { status, headers: NO_STORE });
}

/**
 * Map unexpected route errors to safe API responses. Internal details are
 * logged server-side and never returned to the client.
 */
export function handleRouteError(error: unknown, context: string): NextResponse {
  if (error instanceof ConfigError) {
    console.error(`[api] ${context}: server configuration is incomplete:`, error.issues);
    return errorResponse(500, "INTERNAL_ERROR", "The server is not configured correctly");
  }
  console.error(`[api] ${context}: unexpected error:`, error);
  return errorResponse(500, "INTERNAL_ERROR", "An unexpected error occurred");
}
