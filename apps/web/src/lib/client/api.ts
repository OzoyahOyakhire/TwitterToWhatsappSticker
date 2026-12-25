import {
  API_ERROR_CODES,
  type ApiErrorCode,
  type ConvertResponse,
  type DeleteStickerResponse,
  type JobResponse,
  type StickerResponse,
} from "@whatsapp-sticker/shared/media";

export type ClientErrorCode = ApiErrorCode | "NETWORK_ERROR";

/** Error thrown by every client API helper. `message` is safe to show to users. */
export class ApiClientError extends Error {
  readonly code: ClientErrorCode;
  readonly status: number;
  readonly details?: Record<string, unknown>;
  readonly retryAfterSeconds?: number;

  constructor(
    code: ClientErrorCode,
    message: string,
    options: { status?: number; details?: Record<string, unknown>; retryAfterSeconds?: number } = {},
  ) {
    super(message);
    this.name = "ApiClientError";
    this.code = code;
    this.status = options.status ?? 0;
    if (options.details !== undefined) this.details = options.details;
    if (options.retryAfterSeconds !== undefined) this.retryAfterSeconds = options.retryAfterSeconds;
  }
}

function isApiErrorCode(value: string | undefined): value is ApiErrorCode {
  return value !== undefined && (API_ERROR_CODES as readonly string[]).includes(value);
}

function retryAfterFromHeader(value: string | null): number | undefined {
  if (!value) return undefined;
  const parsed = Number(value);
  return Number.isFinite(parsed) && parsed > 0 ? Math.ceil(parsed) : undefined;
}

function toClientError(status: number, payload: unknown, retryAfterHeader?: string | null): ApiClientError {
  let code: string | undefined;
  let message: string | undefined;
  let details: Record<string, unknown> | undefined;
  let retryAfterSeconds = retryAfterFromHeader(retryAfterHeader ?? null);

  if (payload && typeof payload === "object" && "error" in payload) {
    const error = (payload as { error?: unknown }).error;
    if (error && typeof error === "object") {
      const record = error as Record<string, unknown>;
      if (typeof record.code === "string") code = record.code;
      if (typeof record.message === "string") message = record.message;
      if (record.details && typeof record.details === "object" && !Array.isArray(record.details)) {
        details = record.details as Record<string, unknown>;
        const retry = details.retryAfterSeconds;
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
    ...(details !== undefined ? { details } : {}),
    ...(retryAfterSeconds !== undefined ? { retryAfterSeconds } : {}),
  });
}

async function requestJson<T>(input: string, init?: RequestInit): Promise<T> {
  let response: Response;
  try {
    response = await fetch(input, { cache: "no-store", ...init });
  } catch (error) {
    if (init?.signal?.aborted) {
      throw new ApiClientError("NETWORK_ERROR", "The request was cancelled.");
    }
    throw new ApiClientError("NETWORK_ERROR", "Couldn't reach the server. Check your connection and try again.", {
      details: { cause: error instanceof Error ? error.message : undefined },
    });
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

export interface UploadAnimationOptions {
  trimToSeconds: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/**
 * Upload an animation with `POST /api/convert` using XMLHttpRequest so the UI
 * can show real upload progress. Resolves with the 202 response.
 */
export function uploadAnimation(file: File, options: UploadAnimationOptions): Promise<ConvertResponse> {
  return new Promise<ConvertResponse>((resolve, reject) => {
    if (options.signal?.aborted) {
      reject(new ApiClientError("NETWORK_ERROR", "The upload was cancelled."));
      return;
    }

    const xhr = new XMLHttpRequest();
    xhr.open("POST", "/api/convert");
    xhr.responseType = "text";
    xhr.timeout = 180_000;

    const onAbort = () => xhr.abort();
    options.signal?.addEventListener("abort", onAbort, { once: true });
    const cleanup = () => options.signal?.removeEventListener("abort", onAbort);

    xhr.upload.onprogress = (event) => {
      if (event.lengthComputable && event.total > 0) {
        options.onProgress?.(Math.min(1, event.loaded / event.total));
      }
    };
    xhr.onerror = () => {
      cleanup();
      reject(new ApiClientError("NETWORK_ERROR", "Couldn't reach the server. Check your connection and try again."));
    };
    xhr.ontimeout = () => {
      cleanup();
      reject(new ApiClientError("NETWORK_ERROR", "The upload timed out. Please try again."));
    };
    xhr.onabort = () => {
      cleanup();
      reject(new ApiClientError("NETWORK_ERROR", "The upload was cancelled."));
    };
    xhr.onload = () => {
      cleanup();
      let payload: unknown = null;
      if (xhr.responseText) {
        try {
          payload = JSON.parse(xhr.responseText);
        } catch {
          payload = null;
        }
      }
      if (xhr.status >= 200 && xhr.status < 300) {
        const response = payload as ConvertResponse | null;
        if (response?.conversion?.id && response.deleteToken) {
          resolve(response);
        } else {
          reject(new ApiClientError("NETWORK_ERROR", "The server returned an unexpected response. Please try again."));
        }
        return;
      }
      reject(toClientError(xhr.status, payload, xhr.getResponseHeader("Retry-After")));
    };

    const form = new FormData();
    form.set("file", file, file.name);
    form.set("trimToSeconds", String(options.trimToSeconds));
    xhr.send(form);
  });
}

/** Start a conversion from a pasted link (`POST /api/extract`). */
export function requestExtraction(url: string, options: { signal?: AbortSignal } = {}): Promise<ConvertResponse> {
  return requestJson<ConvertResponse>("/api/extract", {
    method: "POST",
    headers: { "Content-Type": "application/json" },
    body: JSON.stringify({ url }),
    signal: options.signal,
  });
}

export function getJob(id: string, options: { signal?: AbortSignal } = {}): Promise<JobResponse> {
  return requestJson<JobResponse>(`/api/jobs/${encodeURIComponent(id)}`, { signal: options.signal });
}

export function getSticker(id: string, options: { signal?: AbortSignal } = {}): Promise<StickerResponse> {
  return requestJson<StickerResponse>(`/api/stickers/${encodeURIComponent(id)}`, { signal: options.signal });
}

export function deleteSticker(id: string, deleteToken: string): Promise<DeleteStickerResponse> {
  return requestJson<DeleteStickerResponse>(`/api/stickers/${encodeURIComponent(id)}`, {
    method: "DELETE",
    headers: { "x-sticker-delete-token": deleteToken },
  });
}

export interface Capabilities {
  extractionEnabled: boolean;
}

export function getCapabilities(options: { signal?: AbortSignal } = {}): Promise<Capabilities> {
  return requestJson<Capabilities>("/api/capabilities", { signal: options.signal });
}

/** Same-origin URL that streams the sticker WebP with an attachment disposition. */
export function stickerDownloadUrl(id: string): string {
  return `/api/stickers/${encodeURIComponent(id)}?download=1`;
}
