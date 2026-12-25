import http from "node:http";
import type { AddressInfo } from "node:net";
import { createSafeHttpClient, type SafeHttpClient } from "./safe-http";
import { isPublicIpAddress, type HostResolver } from "./url-safety";

/** Fake hostnames that pass static URL validation; the resolver maps them to loopback. */
export const TEST_HOST = "sticker-test.example";
export const TEST_CDN_HOST = "cdn.sticker-test.example";

export interface RecordedHttpRequest {
  method: string | undefined;
  url: string | undefined;
  headers: http.IncomingHttpHeaders;
  body: string;
}

export interface LocalHttpServer {
  port: number;
  requests: RecordedHttpRequest[];
  close(): Promise<void>;
}

/** Loopback HTTP server for extraction tests (the handler runs after the request body is read). */
export async function startLocalHttpServer(handler: http.RequestListener): Promise<LocalHttpServer> {
  const requests: RecordedHttpRequest[] = [];
  const server = http.createServer((req, res) => {
    const chunks: Buffer[] = [];
    req.on("data", (chunk: Buffer) => chunks.push(chunk));
    req.on("end", () => {
      requests.push({
        method: req.method,
        url: req.url,
        headers: req.headers,
        body: Buffer.concat(chunks).toString("utf8"),
      });
      handler(req, res);
    });
  });
  await new Promise<void>((resolve) => server.listen(0, "127.0.0.1", resolve));
  const port = (server.address() as AddressInfo).port;
  return {
    port,
    requests,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
}

/** Resolves the test hostnames to loopback; unknown hostnames fail like NXDOMAIN. */
export function createLoopbackResolver(extra: Record<string, string> = {}): HostResolver {
  const table: Record<string, string> = {
    [TEST_HOST]: "127.0.0.1",
    [TEST_CDN_HOST]: "127.0.0.1",
    ...extra,
  };
  return async (hostname) => {
    const address = table[hostname];
    if (!address) throw new Error(`Unexpected hostname in test: ${hostname}`);
    return [{ address, family: 4 }];
  };
}

/** Safe HTTP client that allows loopback (for the local test server) and public IPs only. */
export function createLocalTestHttpClient(resolver: HostResolver = createLoopbackResolver()): SafeHttpClient {
  return createSafeHttpClient({
    resolver,
    isAllowedAddress: (ip) => ip === "127.0.0.1" || isPublicIpAddress(ip),
  });
}

export function localSiteUrl(port: number, path: string, hostname: string = TEST_HOST): URL {
  return new URL(`http://${hostname}:${port}${path}`);
}

/** Minimal valid-enough animated format signatures for `detectSourceFormat`. */
export function gifBytes(suffix = "payload"): Uint8Array {
  return new TextEncoder().encode(`GIF89a${suffix}`);
}

export function mp4Bytes(suffix = "payload"): Uint8Array {
  const header = Uint8Array.from([0x00, 0x00, 0x00, 0x18, 0x66, 0x74, 0x79, 0x70, 0x69, 0x73, 0x6f, 0x6d]);
  const tail = new TextEncoder().encode(suffix);
  const out = new Uint8Array(header.byteLength + tail.byteLength);
  out.set(header, 0);
  out.set(tail, header.byteLength);
  return out;
}
