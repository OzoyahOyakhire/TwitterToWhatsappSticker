import type { ConvertResponse } from "@whatsapp-sticker/shared/media";
import { API_BASE_URL, ApiClientError, toClientError } from "./api";
import { guessMimeType, type Clip } from "./clip";

export interface UploadAnimationOptions {
  trimToSeconds: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/** Web fallback (used only by the browser preview build): fetch → Blob → FormData → fetch. */
export async function uploadAnimation(clip: Clip, options: UploadAnimationOptions): Promise<ConvertResponse> {
  let blob: Blob;
  try {
    const source = await fetch(clip.uri);
    blob = await source.blob();
  } catch {
    if (options.signal?.aborted) throw new ApiClientError("NETWORK_ERROR", "The upload was cancelled.");
    throw new ApiClientError("NETWORK_ERROR", "Couldn't read that clip. Pick it again and retry.");
  }

  const form = new FormData();
  form.append("file", blob, clip.name);
  form.append("trimToSeconds", String(options.trimToSeconds));
  options.onProgress?.(0.35);

  let response: Response;
  try {
    response = await fetch(`${API_BASE_URL}/api/convert`, { method: "POST", body: form, signal: options.signal });
  } catch {
    if (options.signal?.aborted) throw new ApiClientError("NETWORK_ERROR", "The upload was cancelled.");
    throw new ApiClientError("NETWORK_ERROR", "Couldn't reach the server. Check your connection and try again.");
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
  if (response.ok) {
    const result = payload as ConvertResponse | null;
    if (result?.conversion?.id && result.deleteToken) {
      options.onProgress?.(1);
      return result;
    }
    throw new ApiClientError("NETWORK_ERROR", "The server returned an unexpected response. Please try again.");
  }
  throw toClientError(response.status, payload, response.headers.get("Retry-After"));
}

export { guessMimeType };
