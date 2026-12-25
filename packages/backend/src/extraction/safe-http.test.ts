import http from "node:http";
import type { AddressInfo } from "node:net";
import { afterEach, describe, expect, it } from "vitest";
import { ExtractionError } from "./errors";
import { createSafeHttpClient, DEFAULT_USER_AGENT, type SafeHttpClient } from "./safe-http";
import { isPublicIpAddress, type HostResolver } from "./url-safety";

/** Hostname that passes static URL validation; the resolver maps it to loopback. */
const TEST_HOST = "sticker-test.example";

interface RecordedRequest {
  method: string | undefined;
  url: string | undefined;
  headers: http.IncomingHttpHeaders;
  body: string;
}

interface TestServer {
  port: number;
  requests: RecordedRequest[];
  close(): Promise<void>;
}

const servers: TestServer[] = [];

async function startServer(handler: http.RequestListener): Promise<TestServer> {
  const requests: RecordedRequest[] = [];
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
  const testServer: TestServer = {
    port,
    requests,
    close: async () => {
      server.closeAllConnections();
      await new Promise<void>((resolve) => server.close(() => resolve()));
    },
  };
  servers.push(testServer);
  return testServer;
}

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()?.close();
  }
});

/** Maps the fake hostnames to loopback and allows only loopback + public IPs. */
const testResolver: HostResolver = async (hostname) => {
  if (hostname === TEST_HOST || hostname === `cdn.${TEST_HOST}`) return [{ address: "127.0.0.1", family: 4 }];
  if (hostname === "rebind.example") return [{ address: "10.0.0.5", family: 4 }];
  throw new Error(`Unexpected hostname in test: ${hostname}`);
};

function createTestClient(overrides: { maxRedirects?: number } = {}): SafeHttpClient {
  return createSafeHttpClient({
    resolver: testResolver,
    isAllowedAddress: (ip) => ip === "127.0.0.1" || isPublicIpAddress(ip),
    ...overrides,
  });
}

function siteUrl(port: number, path: string): URL {
  return new URL(`http://${TEST_HOST}:${port}${path}`);
}

async function expectExtractionError(promise: Promise<unknown>): Promise<ExtractionError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ExtractionError);
    return error as ExtractionError;
  }
  throw new Error("Expected the request to fail with ExtractionError");
}

describe("NodeSafeHttpClient", () => {
  it("performs a GET against a validated, pinned address and returns status, headers and bytes", async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "image/gif", "X-Test": "yes" });
      res.end("GIF89a-bytes");
    });
    const client = createTestClient();

    const response = await client.request(siteUrl(server.port, "/cat.gif?size=big"), {
      maxBytes: 1024,
      timeoutMs: 5_000,
    });

    expect(response.status).toBe(200);
    expect(response.headers["content-type"]).toBe("image/gif");
    expect(response.headers["x-test"]).toBe("yes");
    expect(new TextDecoder().decode(response.body)).toBe("GIF89a-bytes");
    expect(response.finalUrl).toBe(siteUrl(server.port, "/cat.gif?size=big").toString());
    expect(server.requests).toHaveLength(1);
    expect(server.requests[0]).toMatchObject({ method: "GET", url: "/cat.gif?size=big" });
    expect(server.requests[0]?.headers["user-agent"]).toBe(DEFAULT_USER_AGENT);
    expect(server.requests[0]?.headers["accept-encoding"]).toBe("identity");
  });

  it("sends POST bodies and custom headers", async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<div>ok</div>");
    });
    const client = createTestClient();

    const response = await client.request(siteUrl(server.port, "/submit"), {
      method: "POST",
      headers: { "Content-Type": "application/x-www-form-urlencoded", "HX-Request": "true" },
      body: new TextEncoder().encode("id=https%3A%2F%2Fx.com&tt=abc"),
      maxBytes: 1024,
      timeoutMs: 5_000,
    });

    expect(response.status).toBe(200);
    expect(server.requests[0]).toMatchObject({
      method: "POST",
      url: "/submit",
      body: "id=https%3A%2F%2Fx.com&tt=abc",
    });
    expect(server.requests[0]?.headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(server.requests[0]?.headers["hx-request"]).toBe("true");
    expect(server.requests[0]?.headers["content-length"]).toBe(String("id=https%3A%2F%2Fx.com&tt=abc".length));
  });

  it("aborts responses larger than maxBytes with the requested error code", async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(200, { "Content-Type": "video/mp4" });
      res.end(Buffer.alloc(4096, 7));
    });
    const client = createTestClient();

    const fileTooLarge = await expectExtractionError(
      client.request(siteUrl(server.port, "/big.mp4"), {
        maxBytes: 1000,
        tooLargeCode: "FILE_TOO_LARGE",
        timeoutMs: 5_000,
      }),
    );
    expect(fileTooLarge.code).toBe("FILE_TOO_LARGE");
    expect(fileTooLarge.retryable).toBe(false);
    expect(fileTooLarge.message).toMatch(/size limit/);

    const generic = await expectExtractionError(
      client.request(siteUrl(server.port, "/big.mp4"), { maxBytes: 1000, timeoutMs: 5_000 }),
    );
    expect(generic.code).toBe("EXTRACTION_FAILED");
    expect(generic.message).toMatch(/too large/);
  });

  it("times out stalled requests with a retryable error", async () => {
    const server = await startServer(() => {
      // Never respond.
    });
    const client = createTestClient();

    const startedAt = Date.now();
    const error = await expectExtractionError(
      client.request(siteUrl(server.port, "/stall"), { maxBytes: 1024, timeoutMs: 200 }),
    );
    expect(error.code).toBe("EXTRACTION_FAILED");
    expect(error.retryable).toBe(true);
    expect(error.message).toMatch(/timed out/);
    expect(Date.now() - startedAt).toBeLessThan(3_000);
  });

  it("honours AbortSignal, both pre-aborted and aborted mid-request", async () => {
    const server = await startServer(() => {
      // Never respond.
    });
    const client = createTestClient();

    const preAborted = new AbortController();
    preAborted.abort();
    const preError = await expectExtractionError(
      client.request(siteUrl(server.port, "/stall"), { maxBytes: 1024, timeoutMs: 5_000, signal: preAborted.signal }),
    );
    expect(preError.retryable).toBe(true);
    expect(preError.message).toMatch(/aborted/);

    const controller = new AbortController();
    const pending = client.request(siteUrl(server.port, "/stall"), {
      maxBytes: 1024,
      timeoutMs: 5_000,
      signal: controller.signal,
    });
    setTimeout(() => controller.abort(), 50);
    const midError = await expectExtractionError(pending);
    expect(midError.message).toMatch(/aborted/);
  });

  it("returns non-2xx responses to the caller (providers decide what they mean)", async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(404, { "Content-Type": "text/html" });
      res.end("missing");
    });
    const response = await createTestClient().request(siteUrl(server.port, "/missing"), {
      maxBytes: 1024,
      timeoutMs: 5_000,
    });
    expect(response.status).toBe(404);
    expect(new TextDecoder().decode(response.body)).toBe("missing");
  });

  it("follows relative and absolute redirects, changing POST to GET only where appropriate", async () => {
    const server = await startServer((req, res) => {
      if (req.url === "/start") {
        res.writeHead(302, { Location: "/step" });
        res.end("redirect body ignored");
        return;
      }
      if (req.url === "/step") {
        res.writeHead(307, { Location: `http://${TEST_HOST}:${server.port}/final` });
        res.end();
        return;
      }
      res.writeHead(200, { "Content-Type": "text/plain" });
      res.end(`landed:${req.method}`);
    });
    const client = createTestClient();

    const getResponse = await client.request(siteUrl(server.port, "/start"), { maxBytes: 1024, timeoutMs: 5_000 });
    expect(getResponse.status).toBe(200);
    expect(new TextDecoder().decode(getResponse.body)).toBe("landed:GET");
    expect(getResponse.finalUrl).toBe(siteUrl(server.port, "/final").toString());
    expect(server.requests.map((request) => request.url)).toEqual(["/start", "/step", "/final"]);

    server.requests.length = 0;
    const postResponse = await client.request(siteUrl(server.port, "/start"), {
      method: "POST",
      body: new TextEncoder().encode("payload"),
      maxBytes: 1024,
      timeoutMs: 5_000,
    });
    // 302 turned the POST into a GET before reaching /step.
    expect(new TextDecoder().decode(postResponse.body)).toBe("landed:GET");
    expect(server.requests[1]?.method).toBe("GET");
    expect(server.requests[1]?.body).toBe("");
  });

  it("stops after the configured redirect limit", async () => {
    const server = await startServer((_req, res) => {
      res.writeHead(302, { Location: "/loop" });
      res.end();
    });
    const client = createTestClient({ maxRedirects: 2 });

    const error = await expectExtractionError(
      client.request(siteUrl(server.port, "/loop"), { maxBytes: 1024, timeoutMs: 5_000 }),
    );
    expect(error.code).toBe("EXTRACTION_FAILED");
    expect(error.message).toMatch(/redirected too many times/);
    expect(error.retryable).toBe(false);
    expect(server.requests).toHaveLength(3); // initial + 2 redirects
  });

  it("rejects redirects to private hosts, private DNS answers, credentialed URLs and non-http schemes", async () => {
    let location = "";
    const server = await startServer((_req, res) => {
      res.writeHead(302, { Location: location });
      res.end();
    });
    const client = createTestClient();

    location = "http://169.254.169.254/latest/meta-data/";
    const metadataError = await expectExtractionError(
      client.request(siteUrl(server.port, "/go"), { maxBytes: 1024, timeoutMs: 5_000 }),
    );
    expect(metadataError.code).toBe("UNSAFE_URL");

    location = "http://localhost/admin";
    expect((await expectExtractionError(client.request(siteUrl(server.port, "/go"), { maxBytes: 1024, timeoutMs: 5_000 }))).code).toBe(
      "UNSAFE_URL",
    );

    location = "http://rebind.example/secret";
    expect((await expectExtractionError(client.request(siteUrl(server.port, "/go"), { maxBytes: 1024, timeoutMs: 5_000 }))).code).toBe(
      "UNSAFE_URL",
    );

    location = "http://user:pass@sticker-test.example/a";
    expect((await expectExtractionError(client.request(siteUrl(server.port, "/go"), { maxBytes: 1024, timeoutMs: 5_000 }))).code).toBe(
      "INVALID_URL",
    );

    location = "file:///etc/passwd";
    expect((await expectExtractionError(client.request(siteUrl(server.port, "/go"), { maxBytes: 1024, timeoutMs: 5_000 }))).code).toBe(
      "INVALID_URL",
    );
  });

  it("rejects requests to private targets before opening a socket", async () => {
    const client = createTestClient();
    const error = await expectExtractionError(
      client.request(new URL("http://127.0.0.1:9/secret"), { maxBytes: 1024, timeoutMs: 1_000 }),
    );
    expect(error.code).toBe("UNSAFE_URL");

    const invalid = await expectExtractionError(
      client.request(new URL("ftp://sticker-test.example/file"), { maxBytes: 1024, timeoutMs: 1_000 }),
    );
    expect(invalid.code).toBe("INVALID_URL");
  });

  it("maps refused connections (for example blocked non-standard ports) to a retryable failure", async () => {
    // The test server is closed, so nothing listens on this port.
    const server = await startServer((_req, res) => {
      res.end();
    });
    const port = server.port;
    await server.close();
    servers.pop();

    const error = await expectExtractionError(
      createTestClient().request(siteUrl(port, "/gone"), { maxBytes: 1024, timeoutMs: 2_000 }),
    );
    expect(error.code).toBe("EXTRACTION_FAILED");
    expect(error.retryable).toBe(true);
  });
});
