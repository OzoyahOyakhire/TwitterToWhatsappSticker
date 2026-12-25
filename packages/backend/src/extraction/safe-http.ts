import http from "node:http";
import https from "node:https";
import type { LookupFunction } from "node:net";
import { ExtractionError } from "./errors";
import { parseExtractionUrl, resolveSafeTarget, type HostResolver, type ResolvedTarget } from "./url-safety";

export const DEFAULT_USER_AGENT =
  "Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/126.0.0.0 Safari/537.36";

const DEFAULT_MAX_REDIRECTS = 5;
const REDIRECT_STATUSES = new Set([301, 302, 303, 307, 308]);

export type TooLargeCode = "FILE_TOO_LARGE" | "EXTRACTION_FAILED";

export interface SafeHttpRequestInit {
  method?: "GET" | "POST";
  headers?: Record<string, string>;
  body?: Uint8Array;
  /** Maximum response body size in bytes; larger responses abort the request. */
  maxBytes: number;
  /** Error code used when the response exceeds `maxBytes`. */
  tooLargeCode?: TooLargeCode;
  /** Total budget for this request, including redirect hops. */
  timeoutMs: number;
  signal?: AbortSignal;
}

export interface SafeHttpResponse {
  status: number;
  headers: http.IncomingHttpHeaders;
  body: Uint8Array;
  finalUrl: string;
}

export interface SafeHttpClient {
  request(url: URL, init: SafeHttpRequestInit): Promise<SafeHttpResponse>;
}

export interface SafeHttpClientOptions {
  resolver?: HostResolver;
  /** Test seam; production always uses the public-address policy. */
  isAllowedAddress?: (ip: string) => boolean;
  maxRedirects?: number;
  userAgent?: string;
}

interface PerformOptions {
  method: "GET" | "POST";
  headers: Record<string, string>;
  body?: Uint8Array;
  maxBytes: number;
  tooLargeCode: TooLargeCode;
  timeoutMs: number;
  signal?: AbortSignal;
}

function stripBrackets(host: string): string {
  return host.startsWith("[") && host.endsWith("]") ? host.slice(1, -1) : host;
}

function networkError(cause: unknown): ExtractionError {
  return new ExtractionError("EXTRACTION_FAILED", "The link could not be downloaded", { retryable: true, cause });
}

/**
 * SSRF-safe HTTP client built on `node:http`/`node:https`.
 *
 * - Every hop (including redirects) is re-validated and DNS-resolved; the
 *   connection is pinned to the validated address via a custom `lookup`.
 * - Redirects are followed manually with a hard hop limit and re-validation.
 * - Response bodies are capped in bytes; timeouts and aborts destroy the socket.
 * - No compression is negotiated, so a gzip bomb cannot bypass the byte cap.
 */
export class NodeSafeHttpClient implements SafeHttpClient {
  private readonly resolver?: HostResolver;
  private readonly isAllowedAddress?: (ip: string) => boolean;
  private readonly maxRedirects: number;
  private readonly userAgent: string;

  constructor(options: SafeHttpClientOptions = {}) {
    this.resolver = options.resolver;
    this.isAllowedAddress = options.isAllowedAddress;
    this.maxRedirects = Math.max(0, Math.min(10, Math.floor(options.maxRedirects ?? DEFAULT_MAX_REDIRECTS)));
    this.userAgent = options.userAgent ?? DEFAULT_USER_AGENT;
  }

  async request(url: URL, init: SafeHttpRequestInit): Promise<SafeHttpResponse> {
    const deadline = Date.now() + Math.max(1, Math.floor(init.timeoutMs));
    const maxBytes = Math.max(1, Math.floor(init.maxBytes));
    const tooLargeCode = init.tooLargeCode ?? "EXTRACTION_FAILED";
    let currentUrl: URL;
    try {
      currentUrl = parseExtractionUrl(url.toString());
    } catch (error) {
      if (error instanceof ExtractionError) throw error;
      throw new ExtractionError("INVALID_URL", "The link is not a valid URL");
    }

    let method: "GET" | "POST" = init.method ?? "GET";
    let body = init.body;

    for (let hop = 0; hop <= this.maxRedirects; hop += 1) {
      const remainingMs = deadline - Date.now();
      if (remainingMs <= 0) {
        throw new ExtractionError("EXTRACTION_FAILED", "The link timed out while downloading", { retryable: true });
      }
      const target: ResolvedTarget = await resolveSafeTarget(currentUrl, {
        ...(this.resolver ? { resolver: this.resolver } : {}),
        ...(this.isAllowedAddress ? { isAllowedAddress: this.isAllowedAddress } : {}),
      });
      const response = await this.performRequest(target, currentUrl, {
        method,
        headers: init.headers ?? {},
        ...(body !== undefined ? { body } : {}),
        maxBytes,
        tooLargeCode,
        timeoutMs: remainingMs,
        ...(init.signal ? { signal: init.signal } : {}),
      });

      const location = response.headers.location;
      if (REDIRECT_STATUSES.has(response.status) && typeof location === "string" && location.length > 0) {
        if (hop === this.maxRedirects) {
          throw new ExtractionError("EXTRACTION_FAILED", "The link redirected too many times");
        }
        let nextUrl: URL;
        try {
          nextUrl = new URL(location, currentUrl);
        } catch {
          throw new ExtractionError("EXTRACTION_FAILED", "The link redirected to an invalid address");
        }
        // Re-run static validation (scheme, credentials, internal names); the
        // next loop iteration resolves and pins the target again.
        try {
          currentUrl = parseExtractionUrl(nextUrl.toString());
        } catch (error) {
          if (error instanceof ExtractionError) throw error;
          throw new ExtractionError("INVALID_URL", "The link redirected to an invalid address");
        }
        if (response.status === 303 || ((response.status === 301 || response.status === 302) && method === "POST")) {
          method = "GET";
          body = undefined;
        }
        continue;
      }
      return response;
    }
    throw new ExtractionError("EXTRACTION_FAILED", "The link redirected too many times");
  }

  private performRequest(target: ResolvedTarget, url: URL, options: PerformOptions): Promise<SafeHttpResponse> {
    return new Promise<SafeHttpResponse>((resolve, reject) => {
      const isHttps = url.protocol === "https:";
      const hostname = stripBrackets(url.hostname);
      const port = url.port !== "" ? Number(url.port) : isHttps ? 443 : 80;
      const headers: Record<string, string> = {
        "User-Agent": this.userAgent,
        Accept: "*/*",
        "Accept-Encoding": "identity",
        Connection: "close",
        ...(options.body !== undefined && options.body.byteLength > 0
          ? { "Content-Length": String(options.body.byteLength) }
          : {}),
        ...options.headers,
      };

      // Pin the connection to the address that passed validation.
      const lookup = ((_hostname: string, lookupOptions: unknown, callback: (...args: unknown[]) => void) => {
        if (lookupOptions && typeof lookupOptions === "object" && (lookupOptions as { all?: boolean }).all) {
          callback(null, [{ address: target.address, family: target.family }]);
        } else {
          callback(null, target.address, target.family);
        }
      }) as unknown as LookupFunction;

      const requestOptions: https.RequestOptions = {
        protocol: url.protocol,
        hostname,
        port,
        path: `${url.pathname}${url.search}`,
        method: options.method,
        headers,
        lookup,
        agent: false,
        ...(isHttps ? { servername: hostname } : {}),
      };

      let settled = false;
      let timer: NodeJS.Timeout | undefined;
      let request: http.ClientRequest | null = null;

      const finish = (complete: () => void): void => {
        if (settled) return;
        settled = true;
        if (timer) clearTimeout(timer);
        options.signal?.removeEventListener("abort", onAbort);
        complete();
      };

      const abortWith = (error: ExtractionError): void => {
        finish(() => reject(error));
        request?.destroy();
      };

      const onAbort = (): void => {
        abortWith(new ExtractionError("EXTRACTION_FAILED", "The download was aborted", { retryable: true }));
      };

      const transport = isHttps ? https : http;
      request = transport.request(requestOptions, (response) => {
        const status = response.statusCode ?? 0;
        const chunks: Buffer[] = [];
        let total = 0;
        response.on("data", (chunk: Buffer) => {
          total += chunk.byteLength;
          if (total > options.maxBytes) {
            const code = options.tooLargeCode;
            const message =
              code === "FILE_TOO_LARGE"
                ? "The linked media exceeds the upload size limit"
                : "The response from the link is too large";
            abortWith(new ExtractionError(code, message));
            response.destroy();
            return;
          }
          chunks.push(chunk);
        });
        response.on("error", (error) => {
          finish(() => reject(networkError(error)));
        });
        response.on("end", () => {
          finish(() =>
            resolve({
              status,
              headers: response.headers,
              body: new Uint8Array(Buffer.concat(chunks)),
              finalUrl: url.toString(),
            }),
          );
        });
      });

      request.on("error", (error) => {
        finish(() => reject(networkError(error)));
      });

      if (options.signal?.aborted) {
        onAbort();
        return;
      }
      options.signal?.addEventListener("abort", onAbort, { once: true });

      timer = setTimeout(() => {
        abortWith(new ExtractionError("EXTRACTION_FAILED", "The link timed out while downloading", { retryable: true }));
      }, Math.max(1, options.timeoutMs));
      timer.unref?.();

      if (options.body !== undefined && options.body.byteLength > 0) {
        request.write(Buffer.from(options.body));
      }
      request.end();
    });
  }
}

export function createSafeHttpClient(options: SafeHttpClientOptions = {}): SafeHttpClient {
  return new NodeSafeHttpClient(options);
}
