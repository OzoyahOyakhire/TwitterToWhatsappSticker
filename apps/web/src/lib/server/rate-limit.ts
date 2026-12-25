import type { NextResponse } from "next/server";
import {
  RateLimiterUnavailableError,
  type RateLimiter,
  type RateLimitRule,
} from "@whatsapp-sticker/backend/rate-limit";
import { errorResponse } from "./http";

export type RateLimitBucket = "convert" | "extract" | "read";

function firstForwardedValue(value: string | null): string | null {
  if (!value) return null;
  const first = value.split(",")[0]?.trim() ?? "";
  return first.length > 0 ? first : null;
}

/**
 * Identify the client for rate limiting. On Vercel `x-vercel-forwarded-for`
 * and `x-real-ip` are set by the platform; elsewhere the first
 * `x-forwarded-for` entry is used and finally a shared "local" bucket.
 */
export function getClientIdentifier(request: Request): string {
  const raw =
    firstForwardedValue(request.headers.get("x-vercel-forwarded-for")) ??
    firstForwardedValue(request.headers.get("x-real-ip")) ??
    firstForwardedValue(request.headers.get("x-forwarded-for")) ??
    "local";
  // Keep only characters that can appear in an IP literal / identifier.
  const cleaned = raw.replace(/[^A-Fa-f0-9:._-]/g, "").slice(0, 64);
  return cleaned.length > 0 ? cleaned : "local";
}

export type RateLimitOutcome =
  | { ok: true; headers: Record<string, string> }
  | { ok: false; response: NextResponse };

export interface EnforceRateLimitOptions {
  /**
   * When true, a limiter backend outage lets the request through (logged at
   * most once a minute). Used for cheap read endpoints. Heavy endpoints
   * (convert/extract) leave this false and fail closed with a 503.
   */
  failOpenOnUnavailable?: boolean;
}

let lastUnavailableLogAt = 0;

/**
 * Consume one unit from the bucket for this client. Returns a ready 429
 * response when the client is over the limit, or a 503 when the limiter
 * backend (Redis) is unavailable.
 */
export async function enforceRateLimit(
  limiter: RateLimiter,
  bucket: RateLimitBucket,
  request: Request,
  rule: RateLimitRule,
  options: EnforceRateLimitOptions = {},
): Promise<RateLimitOutcome> {
  const identifier = getClientIdentifier(request);
  let result;
  try {
    result = await limiter.consume(bucket, identifier, rule);
  } catch (error) {
    const now = Date.now();
    if (!(error instanceof RateLimiterUnavailableError) || now - lastUnavailableLogAt > 60_000) {
      lastUnavailableLogAt = now;
      console.error("[api] rate limiter unavailable:", error instanceof Error ? error.message : error);
    }
    if (options.failOpenOnUnavailable) {
      return { ok: true, headers: {} };
    }
    return {
      ok: false,
      response: errorResponse(503, "INTERNAL_ERROR", "Rate limiting is temporarily unavailable. Please try again shortly."),
    };
  }

  const headers: Record<string, string> = {
    "X-RateLimit-Limit": String(result.limit),
    "X-RateLimit-Remaining": String(result.remaining),
    "X-RateLimit-Reset": String(result.resetSeconds),
  };
  if (!result.allowed) {
    return {
      ok: false,
      response: errorResponse(
        429,
        "RATE_LIMITED",
        "Too many requests. Please wait before trying again.",
        { retryAfterSeconds: result.resetSeconds },
        { ...headers, "Retry-After": String(result.resetSeconds) },
      ),
    };
  }
  return { ok: true, headers };
}
