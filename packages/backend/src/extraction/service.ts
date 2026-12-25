import { UPLOAD_LIMITS } from "@whatsapp-sticker/shared";
import { ExtractionError } from "./errors";
import { DirectMediaProvider, SsstwitterProvider, type ExtractedMedia, type ExtractionProvider } from "./providers";
import { createSafeHttpClient, type SafeHttpClient } from "./safe-http";
import { parseExtractionUrl, type HostResolver } from "./url-safety";

export interface ExtractionCallOptions {
  signal?: AbortSignal;
  timeoutMs?: number;
}

export interface ExtractionService {
  /** Turn a pasted link into source-media bytes, or throw `ExtractionError`. */
  extract(rawUrl: string, options?: ExtractionCallOptions): Promise<ExtractedMedia>;
}

export interface CreateExtractionServiceOptions {
  enabled: boolean;
  providers: ExtractionProvider[];
  timeoutMs: number;
}

/**
 * Provider chain with a feature flag. When `enabled` is false every call fails
 * with `EXTRACTION_DISABLED` before any network access (kill switch).
 */
export function createExtractionService(options: CreateExtractionServiceOptions): ExtractionService {
  const timeoutMs = Math.max(1, options.timeoutMs);
  return {
    async extract(rawUrl, callOptions = {}) {
      if (!options.enabled) {
        throw new ExtractionError("EXTRACTION_DISABLED", "Link extraction is disabled on this deployment");
      }
      const url = parseExtractionUrl(rawUrl);
      const budgetMs = Math.max(1, Math.min(callOptions.timeoutMs ?? timeoutMs, timeoutMs));

      let lastError: ExtractionError | null = null;
      for (const provider of options.providers) {
        if (!provider.handles(url)) continue;
        try {
          const media = await provider.extract({
            url,
            timeoutMs: budgetMs,
            ...(callOptions.signal ? { signal: callOptions.signal } : {}),
          });
          if (media === null) continue;
          if (media.bytes.byteLength === 0) {
            lastError = new ExtractionError("EXTRACTION_FAILED", "The extracted media is empty");
            continue;
          }
          if (media.bytes.byteLength > UPLOAD_LIMITS.maxSourceBytes) {
            throw new ExtractionError("FILE_TOO_LARGE", "The linked media exceeds the upload size limit");
          }
          return media;
        } catch (error) {
          if (error instanceof ExtractionError) {
            // Hard policy failures are final; provider-level failures fall
            // through to the next provider (if any) and are remembered.
            if (
              error.code === "UNSAFE_URL" ||
              error.code === "INVALID_URL" ||
              error.code === "FILE_TOO_LARGE" ||
              error.code === "EXTRACTION_DISABLED"
            ) {
              throw error;
            }
            lastError = error;
            continue;
          }
          throw error;
        }
      }

      throw lastError ?? new ExtractionError("EXTRACTION_FAILED", "No downloadable animation was found at that link");
    },
  };
}

export interface ConfiguredExtractionOptions {
  enabled: boolean;
  thirdPartyBaseUrl: string;
  timeoutMs: number;
  /** Test seams forwarded to the safe HTTP client. */
  http?: SafeHttpClient;
  resolver?: HostResolver;
  isAllowedAddress?: (ip: string) => boolean;
}

/**
 * Build the production provider chain: direct media links first, then the
 * third-party X/Twitter downloader adapter.
 */
export function createConfiguredExtractionService(options: ConfiguredExtractionOptions): ExtractionService {
  const http =
    options.http ??
    createSafeHttpClient({
      ...(options.resolver ? { resolver: options.resolver } : {}),
      ...(options.isAllowedAddress ? { isAllowedAddress: options.isAllowedAddress } : {}),
    });
  const providers: ExtractionProvider[] = [
    new DirectMediaProvider(http, { maxBytes: UPLOAD_LIMITS.maxSourceBytes, timeoutMs: options.timeoutMs }),
    new SsstwitterProvider(http, {
      baseUrl: options.thirdPartyBaseUrl,
      maxMediaBytes: UPLOAD_LIMITS.maxSourceBytes,
      timeoutMs: options.timeoutMs,
    }),
  ];
  return createExtractionService({ enabled: options.enabled, providers, timeoutMs: options.timeoutMs });
}
