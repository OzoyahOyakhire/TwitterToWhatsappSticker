import { SOURCE_FORMAT_INFO, detectSourceFormat, type SourceFormat } from "@whatsapp-sticker/shared";
import { ExtractionError } from "./errors";
import type { SafeHttpClient, SafeHttpResponse } from "./safe-http";
import { isTwitterHost } from "./url-safety";

export interface ExtractionContext {
  url: URL;
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface ExtractedMedia {
  bytes: Uint8Array;
  contentType: string;
  sourceFormat: SourceFormat;
  sourcePlatform: string;
  sourceUrl: string;
}

export interface ExtractionProvider {
  readonly id: string;
  /** Cheap, network-free check whether this provider is relevant for the URL. */
  handles(url: URL): boolean;
  /**
   * Resolve media for the URL. Returns `null` when the provider has nothing
   * for this URL/content (the next provider may try); throws `ExtractionError`
   * for real failures (unsafe URL, service down, no media found, ...).
   */
  extract(context: ExtractionContext): Promise<ExtractedMedia | null>;
}

function contentTypeFor(format: SourceFormat): string {
  return SOURCE_FORMAT_INFO[format].mimeTypes[0] ?? "application/octet-stream";
}

function decodeHtml(body: Uint8Array): string {
  return new TextDecoder("utf-8", { fatal: false }).decode(body);
}

export interface DirectMediaProviderOptions {
  maxBytes: number;
  timeoutMs: number;
}

/**
 * Fetches the link itself and accepts it when the bytes are a supported
 * animation (animated GIF, APNG, WebM or MP4). HTML pages and other non-media
 * responses return `null` so the rest of the provider chain can run.
 */
export class DirectMediaProvider implements ExtractionProvider {
  readonly id = "direct";

  constructor(
    private readonly http: SafeHttpClient,
    private readonly options: DirectMediaProviderOptions,
  ) {}

  handles(): boolean {
    return true;
  }

  async extract(context: ExtractionContext): Promise<ExtractedMedia | null> {
    let response: SafeHttpResponse;
    try {
      response = await this.http.request(context.url, {
        method: "GET",
        headers: { Accept: "image/*,video/*;q=0.9,*/*;q=0.5" },
        maxBytes: this.options.maxBytes,
        tooLargeCode: "FILE_TOO_LARGE",
        timeoutMs: Math.min(this.options.timeoutMs, context.timeoutMs),
        ...(context.signal ? { signal: context.signal } : {}),
      });
    } catch (error) {
      if (error instanceof ExtractionError) {
        // Security and size failures must reach the caller; plain network
        // failures fall through so e.g. a blocked X page can still be tried
        // with the third-party provider.
        if (error.code === "UNSAFE_URL" || error.code === "INVALID_URL" || error.code === "FILE_TOO_LARGE") {
          throw error;
        }
        return null;
      }
      throw error;
    }

    if (response.status < 200 || response.status >= 300) return null;
    const format = detectSourceFormat(response.body);
    if (format === null) return null;
    return {
      bytes: response.body,
      contentType: contentTypeFor(format),
      sourceFormat: format,
      sourcePlatform: "direct",
      sourceUrl: context.url.toString(),
    };
  }
}

const HTML_MAX_BYTES = 512 * 1024;
const MAX_MEDIA_CANDIDATES = 6;
const MEDIA_PATH_PATTERN = /\.(mp4|webm|m4v)$/i;
const SKIPPED_PATH_PATTERN = /\.(m3u8|ts|jpg|jpeg|png|webp|gif|vtt|srt)$/i;

function decodeHtmlEntities(value: string): string {
  return value
    .replace(/&amp;/gi, "&")
    .replace(/&#38;/g, "&")
    .replace(/&#x26;/gi, "&")
    .replace(/&quot;/gi, '"')
    .trim();
}

/**
 * Read the anti-abuse tokens the downloader page embeds in its HTMX form
 * (`include-vals="tt:'…',ts:…,source:'form'"`). Tokens are minted per page
 * load, so callers must fetch the form page right before posting it.
 */
export function parseDownloaderFormTokens(html: string): { tt: string; ts: string } | null {
  const attribute =
    /include-vals\s*=\s*"([^"]*)"/i.exec(html)?.[1] ?? /include-vals\s*=\s*'([^']*)'/i.exec(html)?.[1];
  if (!attribute) return null;
  const decoded = attribute
    .replace(/&#39;|&#x27;/gi, "'")
    .replace(/&quot;/gi, '"')
    .replace(/&amp;/gi, "&");
  const tt = /tt\s*:\s*['"]([^'"]+)['"]/i.exec(decoded)?.[1];
  const ts = /ts\s*:\s*(\d+)/i.exec(decoded)?.[1];
  if (!tt || !ts) return null;
  return { tt, ts };
}

function isLikelyMediaCandidate(candidate: URL, providerHost: string): boolean {
  const path = candidate.pathname.toLowerCase();
  if (SKIPPED_PATH_PATTERN.test(path)) return false;
  const host = candidate.hostname.toLowerCase();
  if (host === "video.twimg.com" || host.endsWith(".twimg.com")) return true;
  // ssstwitter's current result page links the real file through its CDN with
  // no file extension and an empty `data-directurl`:
  //   https://ssscdn.io/ssstwitter/<tweetId>/<mediaId>?st=…&e=…
  // (the response is `application/octet-stream`, the bytes themselves are MP4).
  if (host === "ssscdn.io" || host.endsWith(".ssscdn.io")) return true;
  if (MEDIA_PATH_PATTERN.test(path)) return true;
  // Provider-hosted download endpoints (which usually redirect to the CDN),
  // but not marketing pages that merely start with "download"
  // (e.g. /download-twitter-mp3, which serves an HTML page).
  return host === providerHost && /^\/download(?:\.php|\/|$)/i.test(path) && !/mp3/i.test(path);
}

/**
 * Extract candidate media URLs from the downloader's result HTML. Prefers
 * `data-directurl` attributes (the direct CDN links) before plain anchors, and
 * drops playlist/segment/image links that cannot be converted to a sticker.
 */
export function extractMediaCandidateUrls(html: string, baseUrl: URL): string[] {
  const providerHost = baseUrl.hostname.toLowerCase();
  const rawCandidates: string[] = [];
  for (const match of html.matchAll(/data-directurl\s*=\s*["']([^"']+)["']/gi)) {
    const value = decodeHtmlEntities(match[1] ?? "");
    if (value) rawCandidates.push(value);
  }
  for (const match of html.matchAll(/href\s*=\s*["']([^"']+)["']/gi)) {
    const value = decodeHtmlEntities(match[1] ?? "");
    if (value) rawCandidates.push(value);
  }

  const seen = new Set<string>();
  const results: string[] = [];
  for (const raw of rawCandidates) {
    let candidate: URL;
    try {
      candidate = new URL(raw, baseUrl);
    } catch {
      continue;
    }
    if (candidate.protocol !== "http:" && candidate.protocol !== "https:") continue;
    if (!isLikelyMediaCandidate(candidate, providerHost)) continue;
    const href = candidate.toString();
    if (seen.has(href)) continue;
    seen.add(href);
    results.push(href);
  }
  return results;
}

export interface SsstwitterProviderOptions {
  /** Provider base URL, e.g. `https://ssstwitter.com/`. */
  baseUrl: string;
  maxMediaBytes: number;
  timeoutMs: number;
}

function downloaderStatusError(status: number, action: string): ExtractionError {
  const retryable = status === 429 || status >= 500;
  const details = { status };
  if (status === 429) {
    return new ExtractionError("EXTRACTION_FAILED", "The downloader service is rate limiting requests", {
      retryable: true,
      details,
    });
  }
  if (status === 403) {
    return new ExtractionError("EXTRACTION_FAILED", "The downloader service refused the request", { details });
  }
  return new ExtractionError("EXTRACTION_FAILED", `The downloader service could not ${action}`, {
    retryable,
    details,
  });
}

/**
 * Third-party downloader adapter for X/Twitter links, modelled on
 * ssstwitter.com's server-rendered HTMX form:
 *
 *   1. GET the downloader page and read the per-page `tt` and `ts` tokens.
 *   2. POST the form (`tt`, `ts`, `source=form`, `id=<tweet url>`, `locale=en`).
 *   3. Parse the returned HTML for direct video links and download the first
 *      usable MP4/WebM/GIF.
 *
 * This is an unofficial, untrusted dependency: the page markup and tokens can
 * change at any time, which surfaces as `EXTRACTION_FAILED`. It runs only in
 * the worker process, behind `EXTRACTION_ENABLED`, and all requests go through
 * the SSRF-safe HTTP client (the tweet URL itself is never fetched).
 */
export class SsstwitterProvider implements ExtractionProvider {
  readonly id = "ssstwitter";
  private readonly baseUrl: URL;

  constructor(
    private readonly http: SafeHttpClient,
    private readonly options: SsstwitterProviderOptions,
  ) {
    this.baseUrl = new URL(options.baseUrl);
  }

  handles(url: URL): boolean {
    return isTwitterHost(url.hostname);
  }

  async extract(context: ExtractionContext): Promise<ExtractedMedia | null> {
    if (!this.handles(context.url)) return null;

    const deadline = Date.now() + Math.max(1, Math.min(this.options.timeoutMs, context.timeoutMs));
    const remainingMs = (): number => deadline - Date.now();
    if (remainingMs() <= 0) {
      throw new ExtractionError("EXTRACTION_FAILED", "The download timed out", { retryable: true });
    }

    const home = await this.http.request(this.baseUrl, {
      method: "GET",
      headers: {
        Accept: "text/html,application/xhtml+xml,application/xml;q=0.9,*/*;q=0.8",
        "Accept-Language": "en-US,en;q=0.9",
      },
      maxBytes: HTML_MAX_BYTES,
      timeoutMs: remainingMs(),
      ...(context.signal ? { signal: context.signal } : {}),
    });
    if (home.status < 200 || home.status >= 300) throw downloaderStatusError(home.status, "be reached");

    const tokens = parseDownloaderFormTokens(decodeHtml(home.body));
    if (!tokens) {
      throw new ExtractionError("EXTRACTION_FAILED", "The downloader service returned an unexpected page");
    }

    const formBody = new URLSearchParams({
      tt: tokens.tt,
      ts: tokens.ts,
      source: "form",
      id: context.url.toString(),
      locale: "en",
    }).toString();

    const result = await this.http.request(this.baseUrl, {
      method: "POST",
      headers: {
        "Content-Type": "application/x-www-form-urlencoded",
        Accept: "text/html,application/xhtml+xml",
        "Accept-Language": "en-US,en;q=0.9",
        "HX-Request": "true",
        "HX-Target": "target",
        "HX-Current-URL": this.baseUrl.toString(),
        Origin: this.baseUrl.origin,
        Referer: this.baseUrl.toString(),
      },
      body: new TextEncoder().encode(formBody),
      maxBytes: HTML_MAX_BYTES,
      timeoutMs: remainingMs(),
      ...(context.signal ? { signal: context.signal } : {}),
    });
    if (result.status < 200 || result.status >= 300) throw downloaderStatusError(result.status, "process this link");

    const candidates = extractMediaCandidateUrls(decodeHtml(result.body), this.baseUrl);
    if (candidates.length === 0) {
      throw new ExtractionError("EXTRACTION_FAILED", "No downloadable video was found for this link");
    }

    let lastFailure: ExtractionError | null = null;
    for (const candidate of candidates.slice(0, MAX_MEDIA_CANDIDATES)) {
      if (remainingMs() <= 0) break;
      try {
        const media = await this.http.request(new URL(candidate), {
          method: "GET",
          headers: { Accept: "*/*", Referer: this.baseUrl.toString() },
          maxBytes: this.options.maxMediaBytes,
          tooLargeCode: "FILE_TOO_LARGE",
          timeoutMs: remainingMs(),
          ...(context.signal ? { signal: context.signal } : {}),
        });
        if (media.status < 200 || media.status >= 300) {
          lastFailure = downloaderStatusError(media.status, "deliver the video");
          continue;
        }
        const format = detectSourceFormat(media.body);
        if (format === null) {
          lastFailure = new ExtractionError(
            "UNSUPPORTED_FORMAT",
            "The downloader service returned a file that is not a supported animation",
          );
          continue;
        }
        return {
          bytes: media.body,
          contentType: contentTypeFor(format),
          sourceFormat: format,
          sourcePlatform: "x",
          sourceUrl: context.url.toString(),
        };
      } catch (error) {
        if (error instanceof ExtractionError) {
          if (error.code === "UNSAFE_URL" || error.code === "INVALID_URL" || error.code === "FILE_TOO_LARGE") {
            throw error;
          }
          lastFailure = error;
          continue;
        }
        throw error;
      }
    }

    if (remainingMs() <= 0) {
      throw new ExtractionError("EXTRACTION_FAILED", "The download timed out", { retryable: true });
    }
    throw lastFailure ?? new ExtractionError("EXTRACTION_FAILED", "The downloader service did not provide a usable video");
  }
}
