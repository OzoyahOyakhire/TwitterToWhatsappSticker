import Constants from "expo-constants";
import {
  API_ERROR_CODES,
  type ApiErrorCode,
  type ConvertResponse,
  type DeleteStickerResponse,
  type JobResponse,
  type StickerResponse,
} from "@whatsapp-sticker/shared/media";

export type ClientErrorCode = ApiErrorCode | "NETWORK_ERROR";

/**
 * Where the app talks to the Sticker Studio API. Comes from `extra.apiBaseUrl`
 * in app.config.ts (overridable at build time with EXPO_PUBLIC_API_URL).
 */
export const API_BASE_URL: string = (() => {
  const configured = Constants.expoConfig?.extra?.apiBaseUrl;
  if (typeof configured === "string" && configured.length > 0) return configured.replace(/\/+$/, "");
  return "https://twitter-to-whatsapp-sticker.vercel.app";
})();

/** Error thrown by every client API helper. `message` is safe to show to users. */
export class ApiClientError extends Error {
  readonly code: ClientErrorCode;
  readonly status: number;
  readonly retryAfterSeconds?: number;

  constructor(
    code: ClientErrorCode,
    message: string,
    options: { status?: number; retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.name = "ApiClientError";
    this.code = code;
    this.status = options.status ?? 0;
    if (options.retryAfterSeconds !== undefined) this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

function isApiErrorCode(value: string | undefined): value is ApiErrorCode {
  return value !== undefined && (API_ERROR_CODES as readonly string[]).includes(value);
}

function retryAfterFromHeader(value: string | null | undefined): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.ceil(parsed) : undefined;
}

/** Map a non-2xx API response (envelope `{ error: { code, message } }`) to an ApiClientError. */
export function toClientError(status: number, payload: unknown, retryAfterHeader?: string | null): ApiClientError {
  let code: string | undefined;
  let message: string | undefined;
  let retryAfterSeconds = retryAfterFromHeader(retryAfterHeader);

  if (payload && typeof payload === "object" && "error" in payload) {
    const error = (payload as { error?: unknown }).error;
    if (error && typeof error === "object") {
      const record = error as Record<string, unknown>;
      if (typeof record.code === "string") code = record.code;
      if (typeof record.message === "string") message = record.message;
      if (record.details && typeof record.details === "object" && !Array.isArray(record.details)) {
        const retry = (record.details as Record<string, unknown>).retryAfterSeconds;
        if (typeof retry === "number" && Number.isFinite(retry) && retry > 0) retryAfterSeconds = Math.ceil(retry);
      }
    }
  }

  const resolvedCode: ClientErrorCode = isApiErrorCode(code) ? code : "NETWORK_ERROR";
  const fallbackMessage =
    status === 429
      ? "Too many requests. Please wait a moment and try again."
      : "Something went wrong talking to the server. Please try again.";
  return new ApiClientError(resolvedCode, message ?? fallbackMessage, {
    status,
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  });
}

async function requestJson<T>(path: string, init: RequestInit = {}): Promise<T> {
  const controller = new AbortController();
  const timeout = setTimeout(() => controller.abort(), 45_000);
  const externalSignal = init.signal;
  const onExternalAbort = () => controller.abort();
  externalSignal?.addEventListener("abort", onExternalAbort, { once: true });

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}${path}`, {
      ...init,
      headers: { Accept: "application/json", ...(init.headers ?? {}) },
      signal: controller.signal,
    });
  } catch {
    if (externalSignal?.aborted) throw new ApiClientError("NETWORK_ERROR", "The request was cancelled.");
    throw new ApiClientError("NETWORK_ERROR", "Couldn't reach the server. Check your connection and try again.");
  } finally {
    clearTimeout(timeout);
    externalSignal?.removeEventListener("abort", onExternalAbort);
  }

  const text = await response.text();
  let payload: unknown = null;
  if (text) {
    try {
      payload = JSON.parse(text);
    } catch {
      payload = null;
    }
  }
  if (!response.ok) {
    throw toClientError(response.status, payload, response.headers.get("Retry-After"));
  }
  return payload as T;
}

/** Start a conversion from a pasted link (`POST /api/extract`). X/Twitter links are supported server-side. */
export function requestExtraction(url: string, options: { signal?: AbortSignal } = {}): Promise<ConvertResponse> {
  return requestJson<ConvertResponse>("/api/extract", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
    signal: options.signal,
  });
}

/** Poll a conversion job (`GET /api/jobs/:id`). */
export function getJob(id: string, options: { signal?: AbortSignal } = {}): Promise<JobResponse> {
  return requestJson<JobResponse>(`/api/jobs/${encodeURIComponent(id)}`, { signal: options.signal });
}

/** Fetch a finished sticker's metadata (`GET /api/stickers/:id`). */
export function getSticker(id: string, options: { signal?: AbortSignal } = {}): Promise<StickerResponse> {
  return requestJson<StickerResponse>(`/api/stickers/${encodeURIComponent(id)}`, { signal: options.signal });
}

/** Delete a sticker. Requires the one-time delete token handed out when it was created. */
export function deleteSticker(id: string, deleteToken: string): Promise<DeleteStickerResponse> {
  return requestJson<DeleteStickerResponse>(`/api/stickers/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { "x-sticker-delete-token": deleteToken },
  });
}

export interface Capabilities {
  extractionEnabled: boolean;
}

/** Whether link extraction is enabled on the server (`GET /api/capabilities`). */
export function getCapabilities(options: { signal?: AbortSignal } = {}): Promise<Capabilities> {
  return requestJson<Capabilities>("/api/capabilities", { signal: options.signal });
}

/** Same-origin URL that streams the sticker WebP with an attachment disposition. */
export function stickerDownloadUrl(id: string): string {
  return `${API_BASE_URL}/api/stickers/${encodeURIComponent(id)}?download=1`;
}
