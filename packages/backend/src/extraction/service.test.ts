import { describe, expect, it } from "vitest";
import { UPLOAD_LIMITS } from "@whatsapp-sticker/shared";
import { ExtractionError } from "./errors";
import type { ExtractedMedia, ExtractionProvider } from "./providers";
import type { SafeHttpClient, SafeHttpRequestInit, SafeHttpResponse } from "./safe-http";
import { createConfiguredExtractionService, createExtractionService } from "./service";
import { gifBytes, mp4Bytes } from "./test-utils";

function bytesResponse(status: number, bytes: Uint8Array, contentType: string): SafeHttpResponse {
  return { status, headers: { "content-type": contentType }, body: bytes, finalUrl: "" };
}

function textResponse(status: number, body: string, contentType = "text/html"): SafeHttpResponse {
  return bytesResponse(status, new TextEncoder().encode(body), contentType);
}

class FakeHttpClient implements SafeHttpClient {
  readonly requests: Array<{ url: string; method: string; init: SafeHttpRequestInit }> = [];

  constructor(
    private readonly handler: (url: URL, init: SafeHttpRequestInit) => SafeHttpResponse | Promise<SafeHttpResponse>,
  ) {}

  async request(url: URL, init: SafeHttpRequestInit): Promise<SafeHttpResponse> {
    this.requests.push({ url: url.toString(), method: init.method ?? "GET", init });
    return this.handler(url, init);
  }
}

const DOWNLOADER_BASE = "https://downloader.example/";

async function expectExtractionError(promise: Promise<unknown>): Promise<ExtractionError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ExtractionError);
    return error as ExtractionError;
  }
  throw new Error("Expected an ExtractionError");
}

function downloaderHandler(port: number, video: Uint8Array) {
  void port;
  return (url: URL, init: SafeHttpRequestInit): SafeHttpResponse => {
    if (url.hostname === "x.com") {
      return textResponse(200, "<html><body>Tweet page</body></html>");
    }
    if (url.href === DOWNLOADER_BASE && (init.method ?? "GET") === "GET") {
      return textResponse(
        200,
        `<form include-vals="tt:'tok-1',ts:1797844083,source:'form'"><input name="id"></form>`,
      );
    }
    if (url.href === DOWNLOADER_BASE && init.method === "POST") {
      return textResponse(
        200,
        `<div id="result"><a class="download-btn" data-directurl="https://video.twimg.com/ext_tw_video/1/video.mp4?tag=12">HD</a></div>`,
      );
    }
    if (url.hostname === "video.twimg.com") {
      return bytesResponse(200, video, "video/mp4");
    }
    return textResponse(404, "not found", "text/plain");
  };
}

describe("createExtractionService", () => {
  const media: ExtractedMedia = {
    bytes: gifBytes("direct"),
    contentType: "image/gif",
    sourceFormat: "gif",
    sourcePlatform: "direct",
    sourceUrl: "https://example.com/cat.gif",
  };

  function provider(overrides: Partial<ExtractionProvider> & { id: string }): ExtractionProvider & { calls: string[] } {
    const calls: string[] = [];
    const base: ExtractionProvider = {
      id: overrides.id,
      handles: overrides.handles ?? (() => true),
      extract: async (context) => {
        calls.push(context.url.toString());
        return overrides.extract ? overrides.extract(context) : media;
      },
    };
    return Object.assign(base, { calls });
  }

  it("fails with EXTRACTION_DISABLED before touching providers or URLs when the flag is off", async () => {
    const first = provider({ id: "first" });
    const service = createExtractionService({ enabled: false, providers: [first], timeoutMs: 5_000 });

    const error = await expectExtractionError(service.extract("not-even-a-url"));
    expect(error.code).toBe("EXTRACTION_DISABLED");
    expect(first.calls).toHaveLength(0);
  });

  it("validates the URL before calling providers", async () => {
    const first = provider({ id: "first" });
    const service = createExtractionService({ enabled: true, providers: [first], timeoutMs: 5_000 });

    expect((await expectExtractionError(service.extract("ftp://example.com/x"))).code).toBe("INVALID_URL");
    expect((await expectExtractionError(service.extract("http://127.0.0.1/secret"))).code).toBe("UNSAFE_URL");
    expect(first.calls).toHaveLength(0);
  });

  it("returns the first non-null provider result and skips providers that do not handle the URL", async () => {
    const skipped = provider({ id: "skipped", handles: () => false });
    const first = provider({ id: "first", extract: async () => null });
    const second = provider({ id: "second" });
    const third = provider({ id: "third" });
    const service = createExtractionService({ enabled: true, providers: [skipped, first, second, third], timeoutMs: 5_000 });

    const result = await service.extract("https://example.com/cat.gif");

    expect(result).toBe(media);
    expect(skipped.calls).toHaveLength(0);
    expect(first.calls).toEqual(["https://example.com/cat.gif"]);
    expect(second.calls).toEqual(["https://example.com/cat.gif"]);
    expect(third.calls).toHaveLength(0);
  });

  it("propagates policy failures immediately and keeps provider-level failures for the next provider", async () => {
    const unsafe = provider({
      id: "unsafe",
      extract: async () => {
        throw new ExtractionError("UNSAFE_URL", "private target");
      },
    });
    const fallback = provider({ id: "fallback" });
    const strict = createExtractionService({ enabled: true, providers: [unsafe, fallback], timeoutMs: 5_000 });
    expect((await expectExtractionError(strict.extract("https://example.com/x"))).code).toBe("UNSAFE_URL");
    expect(fallback.calls).toHaveLength(0);

    const failing = provider({
      id: "failing",
      extract: async () => {
        throw new ExtractionError("EXTRACTION_FAILED", "service is down", { retryable: true });
      },
    });
    const recovering = createExtractionService({ enabled: true, providers: [failing, fallback], timeoutMs: 5_000 });
    expect(await recovering.extract("https://example.com/x")).toBe(media);
    expect(fallback.calls).toHaveLength(1);
  });

  it("rethrows a provider-level failure when no later provider succeeds", async () => {
    const failing = provider({
      id: "failing",
      extract: async () => {
        throw new ExtractionError("EXTRACTION_FAILED", "service is rate limiting requests", { retryable: true });
      },
    });
    const skipped = provider({ id: "skipped", handles: () => false });
    const service = createExtractionService({ enabled: true, providers: [failing, skipped], timeoutMs: 5_000 });

    const error = await expectExtractionError(service.extract("https://example.com/x"));
    expect(error.retryable).toBe(true);
    expect(error.message).toMatch(/rate limiting/);
  });

  it("reports a generic non-retryable failure when every provider returns null or empty media", async () => {
    const nothing = provider({ id: "nothing", extract: async () => null });
    const empty = provider({
      id: "empty",
      extract: async () => ({ ...media, bytes: new Uint8Array(0) }),
    });
    const service = createExtractionService({ enabled: true, providers: [nothing, empty], timeoutMs: 5_000 });

    const error = await expectExtractionError(service.extract("https://example.com/page"));
    expect(error.code).toBe("EXTRACTION_FAILED");
    expect(error.retryable).toBe(false);
  });

  it("rejects provider results above the 25 MiB upload limit", async () => {
    const huge = provider({
      id: "huge",
      extract: async () => ({ ...media, bytes: new Uint8Array(UPLOAD_LIMITS.maxSourceBytes + 1) }),
    });
    const service = createExtractionService({ enabled: true, providers: [huge], timeoutMs: 5_000 });

    const error = await expectExtractionError(service.extract("https://example.com/huge.gif"));
    expect(error.code).toBe("FILE_TOO_LARGE");
  });

  it("passes the caller's smaller timeout budget to providers", async () => {
    let seenBudget = 0;
    const spy = provider({
      id: "spy",
      extract: async (context) => {
        seenBudget = context.timeoutMs;
        return media;
      },
    });
    const service = createExtractionService({ enabled: true, providers: [spy], timeoutMs: 30_000 });

    await service.extract("https://example.com/cat.gif", { timeoutMs: 900 });
    expect(seenBudget).toBe(900);

    await service.extract("https://example.com/cat.gif", { timeoutMs: 99_000 });
    expect(seenBudget).toBe(30_000);
  });
});

describe("createConfiguredExtractionService", () => {
  function configured(http: SafeHttpClient, enabled = true, timeoutMs = 5_000) {
    return createConfiguredExtractionService({ enabled, thirdPartyBaseUrl: DOWNLOADER_BASE, timeoutMs, http });
  }

  it("is disabled by default: every call fails with EXTRACTION_DISABLED and sends no requests", async () => {
    const http = new FakeHttpClient(() => textResponse(500, "unused"));
    const error = await expectExtractionError(
      configured(http, false).extract("https://example.com/cat.gif"),
    );
    expect(error.code).toBe("EXTRACTION_DISABLED");
    expect(http.requests).toHaveLength(0);
  });

  it("extracts direct animation links through the direct provider only", async () => {
    const bytes = gifBytes("direct");
    const http = new FakeHttpClient((url) => {
      if (url.href === "https://example.com/cat.gif") return bytesResponse(200, bytes, "image/gif");
      return textResponse(404, "missing", "text/plain");
    });

    const result = await configured(http).extract("https://example.com/cat.gif");

    expect(result).toMatchObject({ sourceFormat: "gif", sourcePlatform: "direct", contentType: "image/gif" });
    expect(http.requests.map((request) => request.url)).toEqual(["https://example.com/cat.gif"]);
  });

  it("fails cleanly for a non-X page that is not media", async () => {
    const http = new FakeHttpClient(() => textResponse(200, "<html><body>Just an article</body></html>"));
    const error = await expectExtractionError(configured(http).extract("https://example.com/article"));
    expect(error.code).toBe("EXTRACTION_FAILED");
    expect(error.retryable).toBe(false);
    expect(http.requests.map((request) => request.url)).toEqual(["https://example.com/article"]);
  });

  it("chains direct → third-party for X links and returns the downloaded MP4", async () => {
    const video = mp4Bytes("from-x");
    const http = new FakeHttpClient(downloaderHandler(0, video));

    const result = await configured(http).extract("https://x.com/someone/status/123456");

    expect(result).toMatchObject({ sourceFormat: "mp4", sourcePlatform: "x", contentType: "video/mp4" });
    expect(Array.from(result.bytes)).toEqual(Array.from(video));
    expect(http.requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      "GET https://x.com/someone/status/123456",
      "GET https://downloader.example/",
      "POST https://downloader.example/",
      "GET https://video.twimg.com/ext_tw_video/1/video.mp4?tag=12",
    ]);
    const form = new URLSearchParams(http.requests[2]?.init.body ? new TextDecoder().decode(http.requests[2].init.body) : "");
    expect(form.get("id")).toBe("https://x.com/someone/status/123456");
    expect(form.get("tt")).toBe("tok-1");
  });

  it("still reaches the third-party provider when X blocks the direct fetch with a network error", async () => {
    const video = mp4Bytes("fallback");
    const handler = downloaderHandler(0, video);
    const http = new FakeHttpClient((url, init) => {
      if (url.hostname === "x.com") {
        throw new ExtractionError("EXTRACTION_FAILED", "The link could not be downloaded", { retryable: true });
      }
      return handler(url, init);
    });

    const result = await configured(http).extract("https://twitter.com/user/status/99");
    expect(result.sourcePlatform).toBe("x");
    expect(result.sourceFormat).toBe("mp4");
  });

  it("surfaces third-party rate limiting as a retryable failure", async () => {
    const handler = downloaderHandler(0, new Uint8Array());
    const http = new FakeHttpClient((url, init) => {
      if (url.href === DOWNLOADER_BASE && init.method === "POST") {
        return textResponse(429, "slow down", "text/plain");
      }
      return handler(url, init);
    });

    const error = await expectExtractionError(configured(http).extract("https://x.com/u/status/1"));
    expect(error.code).toBe("EXTRACTION_FAILED");
    expect(error.retryable).toBe(true);
    expect(error.message).toMatch(/rate limiting/);
  });

  it("honours the call-level timeout budget across the whole chain", async () => {
    const video = mp4Bytes("budget");
    const http = new FakeHttpClient(downloaderHandler(0, video));

    await configured(http, true, 30_000).extract("https://x.com/u/status/1", { timeoutMs: 800 });

    const downloaderRequests = http.requests.filter((request) => request.url === DOWNLOADER_BASE);
    expect(downloaderRequests).toHaveLength(2);
    for (const request of downloaderRequests) {
      expect(request.init.timeoutMs).toBeGreaterThan(0);
      expect(request.init.timeoutMs).toBeLessThanOrEqual(800);
    }
  });
});
