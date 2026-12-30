import { File, UploadType } from "expo-file-system";
import type { ConvertResponse } from "@whatsapp-sticker/shared/media";
import { API_BASE_URL, ApiClientError, toClientError } from "./api";
import { guessMimeType, type Clip } from "./clip";

export interface UploadAnimationOptions {
  trimToSeconds: number;
  onProgress?: (fraction: number) => void;
  signal?: AbortSignal;
}

/**
 * Upload a clip to `POST /api/convert` as multipart form-data.
 *
 * Uses expo-file-system's native upload task so large clips stream from disk
 * (never through JS memory) and report real upload progress.
 */
export async function uploadAnimation(clip: Clip, options: UploadAnimationOptions): Promise<ConvertResponse> {
  let result;
  try {
    const file = new File(clip.uri);
    result = await file.upload(`${API_BASE_URL}/api/convert`, {
      httpMethod: "POST",
      uploadType: UploadType.MULTIPART,
      fieldName: "file",
      mimeType: clip.mimeType ?? guessMimeType(clip.name),
      parameters: { trimToSeconds: String(options.trimToSeconds) },
      onProgress: ({ bytesSent, totalBytes }) => {
        if (totalBytes > 0) options.onProgress?.(Math.min(1, bytesSent / totalBytes));
      },
      signal: options.signal,
    });
  } catch (error) {
    if (options.signal?.aborted) {
      throw new ApiClientError("NETWORK_ERROR", "The upload was cancelled.");
    }
    if (error instanceof ApiClientError) throw error;
    throw new ApiClientError("NETWORK_ERROR", "Couldn't reach the server. Check your connection and try again.");
  }

  let payload: unknown = null;
  if (result.body) {
    try {
      payload = JSON.parse(result.body);
    } catch {
      payload = null;
    }
  }

  if (result.status >= 200 && result.status < 300) {
    const response = payload as ConvertResponse | null;
    if (response?.conversion?.id && response.deleteToken) {
      return response;
    }
    throw new ApiClientError("NETWORK_ERROR", "The server returned an unexpected response. Please try again.");
  }

  const retryAfter = result.headers["retry-after"] ?? result.headers["Retry-After"] ?? null;
  throw toClientError(result.status, payload, retryAfter);
}
