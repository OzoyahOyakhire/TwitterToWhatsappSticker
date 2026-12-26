import { afterEach, describe, expect, it } from "vitest";
import { ExtractionError } from "./errors";
import {
  DirectMediaProvider,
  SsstwitterProvider,
  extractMediaCandidateUrls,
  parseDownloaderFormTokens,
} from "./providers";
import type { SafeHttpClient } from "./safe-http";
import {
  TEST_CDN_HOST,
  TEST_HOST,
  createLocalTestHttpClient,
  gifBytes,
  localSiteUrl,
  mp4Bytes,
  startLocalHttpServer,
  type LocalHttpServer,
} from "./test-utils";

const servers: LocalHttpServer[] = [];

async function server(handler: Parameters<typeof startLocalHttpServer>[0]): Promise<LocalHttpServer> {
  const started = await startLocalHttpServer(handler);
  servers.push(started);
  return started;
}

afterEach(async () => {
  while (servers.length > 0) {
    await servers.pop()?.close();
  }
});

async function expectExtractionError(promise: Promise<unknown>): Promise<ExtractionError> {
  try {
    await promise;
  } catch (error) {
    expect(error).toBeInstanceOf(ExtractionError);
    return error as ExtractionError;
  }
  throw new Error("Expected an ExtractionError");
}

describe("parseDownloaderFormTokens", () => {
  it("reads tt and ts from the HTMX include-vals attribute", () => {
    const html = `<form data-hx-post="/" include-vals="tt:'bde1f5248a05',ts:1797844083,source:'form'"><input name="id"></form>`;
    expect(parseDownloaderFormTokens(html)).toEqual({ tt: "bde1f5248a05", ts: "1797844083" });
  });

  it("handles HTML entities and double-quoted tokens", () => {
    const single = `<form include-vals="tt:&#39;abc123&#39;,ts:42,source:&#39;form&#39;">`;
    expect(parseDownloaderFormTokens(single)).toEqual({ tt: "abc123", ts: "42" });

    const double = `<form include-vals='tt:"xyz",ts:7,source:"form"'>`;
    expect(parseDownloaderFormTokens(double)).toEqual({ tt: "xyz", ts: "7" });
  });

  it("returns null when the attribute or either token is missing", () => {
    expect(parseDownloaderFormTokens("<form></form>")).toBeNull();
    expect(parseDownloaderFormTokens(`include-vals="source:'form'"`)).toBeNull();
    expect(parseDownloaderFormTokens(`include-vals="tt:'abc',ts:soon"`)).toBeNull();
    expect(parseDownloaderFormTokens(`include-vals="ts:123,source:'form'"`)).toBeNull();
  });
});

describe("extractMediaCandidateUrls", () => {
  const base = new URL("https://ssstwitter.com/");

  it("prefers data-directurl links, then hrefs, and filters out non-media links", () => {
    const html = `
      <a class="download-btn" href="https://ssstwitter.com/about">About</a>
      <a class="download-btn" data-directurl="https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/720x1280/high.mp4?tag=12" href="#">HD</a>
      <a href="https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/480x852/low.mp4?tag=12&amp;x=1">SD</a>
      <a href="https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/720x1280/playlist.m3u8">HLS</a>
      <a href="https://pbs.twimg.com/media/thumb.jpg">Thumb</a>
      <a href="https://ssstwitter.com/download.php?id=1">Download</a>
      <a href="javascript:void(0)">JS</a>
      <img src="https://video.twimg.com/ignored.mp4">
    `;
    expect(extractMediaCandidateUrls(html, base)).toEqual([
      "https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/720x1280/high.mp4?tag=12",
      "https://video.twimg.com/ext_tw_video/1/pu/vid/avc1/480x852/low.mp4?tag=12&x=1",
      "https://ssstwitter.com/download.php?id=1",
    ]);
  });

  it("resolves relative download links and deduplicates candidates", () => {
    const html = `
      <a data-directurl="/download.php?id=1">a</a>
      <a data-directurl="https://ssstwitter.com/download.php?id=1">b</a>
      <a data-directurl="not a url">c</a>
    `;
    expect(extractMediaCandidateUrls(html, base)).toEqual(["https://ssstwitter.com/download.php?id=1"]);
  });

  it("returns an empty list when there are no media links", () => {
    expect(extractMediaCandidateUrls("<div class='error'>Wrong link</div>", base)).toEqual([]);
  });

  it("finds ssstwitter's current ssscdn.io download link and ignores marketing/navigation pages", () => {
    // Markup observed on ssstwitter.com's live result page (Dec 2026): the
    // anchor's href is the only real download URL; data-directurl is empty and
    // there is no .mp4 extension.
    const html = `
      <nav>
        <a href="https://ssstwitter.com/download-twitter-mp3">Download Twitter MP3</a>
        <a href="https://ssstwitter.com/download-twitter-mp3" class="nav-link">MP3</a>
        <a href="https://ssstwitter.com/about">About</a>
      </nav>
      <div id="result">
        <a href="https://ssscdn.io/ssstwitter/2134675940009734202/HZ_kb9pbwAAC5xP?st=TBWaOMRS42YCtLAfOA2H8w&amp;e=1798312423"
           data-directurl="" data-url-pos="1"
           class="flex items-center gap-0 justify-center w-full text-center download_link download-btn ">
          <span>Download original video</span>
        </a>
        <script>const rewardLink = button.getAttribute('data-directurl');</script>
      </div>
    `;
    expect(extractMediaCandidateUrls(html, base)).toEqual([
      "https://ssscdn.io/ssstwitter/2134675940009734202/HZ_kb9pbwAAC5xP?st=TBWaOMRS42YCtLAfOA2H8w&e=1798312423",
    ]);
  });

  it("accepts non-empty data-directurl on ssscdn.io and other ssstwitter CDN subdomains", () => {
    const html = `
      <a data-directurl="https://ssscdn.io/ssstwitter/1/abc?st=x&amp;e=2">one</a>
      <a href="https://cdn.ssscdn.io/ssstwitter/2/def?st=y">two</a>
      <a href="https://ssscdn.io/ssstwitter/3/playlist.m3u8">skip playlist</a>
    `;
    expect(extractMediaCandidateUrls(html, base)).toEqual([
      "https://ssscdn.io/ssstwitter/1/abc?st=x&e=2",
      "https://cdn.ssscdn.io/ssstwitter/2/def?st=y",
    ]);
  });
});

describe("DirectMediaProvider", () => {
  it("accepts a direct animation link and labels it as a direct source", async () => {
    const bytes = gifBytes("animated");
    const httpServer = await server((_req, res) => {
      res.writeHead(200, { "Content-Type": "image/gif" });
      res.end(Buffer.from(bytes));
    });
    const provider = new DirectMediaProvider(createLocalTestHttpClient(), { maxBytes: 25 * 1024 * 1024, timeoutMs: 5_000 });

    const result = await provider.extract({ url: localSiteUrl(httpServer.port, "/cat.gif"), timeoutMs: 5_000 });

    expect(result).not.toBeNull();
    expect(result).toMatchObject({ sourceFormat: "gif", sourcePlatform: "direct", contentType: "image/gif" });
    expect(Array.from(result?.bytes ?? [])).toEqual(Array.from(bytes));
    expect(result?.sourceUrl).toBe(localSiteUrl(httpServer.port, "/cat.gif").toString());
  });

  it("detects MP4 bytes behind a URL without a file extension", async () => {
    const bytes = mp4Bytes("video");
    const httpServer = await server((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      res.end(Buffer.from(bytes));
    });
    const provider = new DirectMediaProvider(createLocalTestHttpClient(), { maxBytes: 1024 * 1024, timeoutMs: 5_000 });

    const result = await provider.extract({ url: localSiteUrl(httpServer.port, "/media/123"), timeoutMs: 5_000 });
    expect(result).toMatchObject({ sourceFormat: "mp4", contentType: "video/mp4", sourcePlatform: "direct" });
  });

  it("returns null for HTML pages, error responses and unreachable hosts so other providers can run", async () => {
    const httpServer = await server((req, res) => {
      if (req.url === "/page") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end("<html><body>not media</body></html>");
        return;
      }
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("missing");
    });
    const provider = new DirectMediaProvider(createLocalTestHttpClient(), { maxBytes: 1024 * 1024, timeoutMs: 5_000 });

    expect(await provider.extract({ url: localSiteUrl(httpServer.port, "/page"), timeoutMs: 5_000 })).toBeNull();
    expect(await provider.extract({ url: localSiteUrl(httpServer.port, "/missing.gif"), timeoutMs: 5_000 })).toBeNull();

    const closedPortServer = await startLocalHttpServer((_req, res) => res.end());
    const closedPort = closedPortServer.port;
    await closedPortServer.close();
    expect(
      await provider.extract({ url: localSiteUrl(closedPort, "/cat.gif"), timeoutMs: 2_000 }),
    ).toBeNull();
  });

  it("propagates unsafe URLs and size-limit failures", async () => {
    const httpServer = await server((_req, res) => {
      res.writeHead(200, { "Content-Type": "application/octet-stream" });
      res.end(Buffer.alloc(4096, 1));
    });
    const provider = new DirectMediaProvider(createLocalTestHttpClient(), { maxBytes: 100, timeoutMs: 5_000 });

    const unsafe = await expectExtractionError(
      provider.extract({ url: new URL("http://127.0.0.1/secret"), timeoutMs: 5_000 }),
    );
    expect(unsafe.code).toBe("UNSAFE_URL");

    const tooLarge = await expectExtractionError(
      provider.extract({ url: localSiteUrl(httpServer.port, "/big.mp4"), timeoutMs: 5_000 }),
    );
    expect(tooLarge.code).toBe("FILE_TOO_LARGE");
  });
});

function downloaderPage(port: number, token = "tok123", ts = "1797844083"): string {
  return `<!DOCTYPE html><html><body>
    <form data-hx-post="/" include-vals="tt:'${token}',ts:${ts},source:'form'">
      <input id="main_page_text" name="id" type="text">
      <input id="locale" name="locale" type="hidden" value="en">
    </form>
  </body></html>`;
}

function resultPage(directUrl: string | null, hrefs: string[] = []): string {
  const anchors = hrefs.map((href) => `<a href="${href}">link</a>`).join("");
  const direct = directUrl ? `<a class="download-btn quality-best" data-directurl="${directUrl}" href="#">HD</a>` : "";
  return `<div id="result">${direct}${anchors}</div>`;
}

describe("SsstwitterProvider", () => {
  function createProvider(port: number, options: { maxMediaBytes?: number } = {}) {
    return new SsstwitterProvider(createLocalTestHttpClient(), {
      baseUrl: `http://${TEST_HOST}:${port}/`,
      maxMediaBytes: options.maxMediaBytes ?? 1024 * 1024,
      timeoutMs: 8_000,
    });
  }

  it("only handles X/Twitter links", async () => {
    const provider = createProvider(1);
    expect(provider.handles(new URL("https://x.com/user/status/123"))).toBe(true);
    expect(provider.handles(new URL("https://mobile.twitter.com/user/status/123"))).toBe(true);
    expect(provider.handles(new URL("https://example.com/cat.gif"))).toBe(false);

    expect(await provider.extract({ url: new URL("https://example.com/cat.gif"), timeoutMs: 1_000 })).toBeNull();
  });

  it("fetches the form tokens, posts the link and downloads the first usable media link", async () => {
    const video = mp4Bytes("x-video");
    const httpServer = await server((req, res) => {
      if (req.method === "GET" && req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(downloaderPage(httpServer.port));
        return;
      }
      if (req.method === "POST" && req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/html" });
        const cdn = `http://${TEST_CDN_HOST}:${httpServer.port}`;
        res.end(
          resultPage(null, [`${cdn}/missing-video.mp4`, `${cdn}/video.mp4?tag=12`, `${cdn}/playlist.m3u8`]),
        );
        return;
      }
      if (req.url === "/video.mp4?tag=12") {
        res.writeHead(200, { "Content-Type": "video/mp4" });
        res.end(Buffer.from(video));
        return;
      }
      res.writeHead(404, { "Content-Type": "text/plain" });
      res.end("missing");
    });
    const provider = createProvider(httpServer.port);
    const tweetUrl = new URL("https://x.com/someone/status/123456789");

    const result = await provider.extract({ url: tweetUrl, timeoutMs: 8_000 });

    expect(result).not.toBeNull();
    expect(result).toMatchObject({ sourceFormat: "mp4", sourcePlatform: "x", contentType: "video/mp4" });
    expect(Array.from(result?.bytes ?? [])).toEqual(Array.from(video));
    expect(result?.sourceUrl).toBe(tweetUrl.toString());

    // Request sequence: form page, form POST, 404 candidate, then usable candidate.
    expect(httpServer.requests.map((request) => `${request.method} ${request.url}`)).toEqual([
      "GET /",
      "POST /",
      "GET /missing-video.mp4",
      "GET /video.mp4?tag=12",
    ]);
    const formPost = httpServer.requests[1];
    expect(formPost?.headers["content-type"]).toBe("application/x-www-form-urlencoded");
    expect(formPost?.headers["hx-request"]).toBe("true");
    expect(formPost?.headers.origin).toBe(`http://${TEST_HOST}:${httpServer.port}`);
    const form = new URLSearchParams(formPost?.body ?? "");
    expect(Object.fromEntries(form.entries())).toEqual({
      tt: "tok123",
      ts: "1797844083",
      source: "form",
      id: tweetUrl.toString(),
      locale: "en",
    });
  });

  it("prefers data-directurl CDN links and skips playlist links", async () => {
    const video = mp4Bytes("direct");
    const httpServer = await server((req, res) => {
      if (req.method === "GET" && req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(downloaderPage(httpServer.port));
        return;
      }
      if (req.method === "POST" && req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(resultPage(`http://${TEST_CDN_HOST}:${httpServer.port}/direct.mp4`, [`http://${TEST_CDN_HOST}:${httpServer.port}/playlist.m3u8`]));
        return;
      }
      if (req.url === "/direct.mp4") {
        res.writeHead(200, { "Content-Type": "video/mp4" });
        res.end(Buffer.from(video));
        return;
      }
      res.writeHead(404);
      res.end();
    });
    const provider = createProvider(httpServer.port);

    const result = await provider.extract({ url: new URL("https://twitter.com/user/status/42"), timeoutMs: 8_000 });
    expect(result?.sourceFormat).toBe("mp4");
    expect(httpServer.requests.map((request) => request.url)).toEqual(["/", "/", "/direct.mp4"]);
  });

  it("throws EXTRACTION_FAILED when the result page has no media links", async () => {
    const httpServer = await server((req, res) => {
      if (req.method === "GET") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(downloaderPage(httpServer.port));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<div id='result'><p>This tweet has no video</p></div>");
    });
    const error = await expectExtractionError(
      createProvider(httpServer.port).extract({ url: new URL("https://x.com/u/status/1"), timeoutMs: 5_000 }),
    );
    expect(error.code).toBe("EXTRACTION_FAILED");
    expect(error.message).toMatch(/No downloadable video/);
    expect(error.retryable).toBe(false);
  });

  it("throws EXTRACTION_FAILED when the downloader page has no form tokens", async () => {
    const httpServer = await server((_req, res) => {
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end("<html><body>Changed page</body></html>");
    });
    const error = await expectExtractionError(
      createProvider(httpServer.port).extract({ url: new URL("https://x.com/u/status/1"), timeoutMs: 5_000 }),
    );
    expect(error.code).toBe("EXTRACTION_FAILED");
    expect(error.message).toMatch(/unexpected page/);
    expect(error.retryable).toBe(false);
    expect(httpServer.requests).toHaveLength(1);
  });

  it("maps downloader 5xx and 429 responses to retryable failures and 403 to non-retryable", async () => {
    for (const [status, retryable] of [
      [503, true],
      [429, true],
      [403, false],
      [404, false],
    ] as const) {
      const httpServer = await server((_req, res) => {
        res.writeHead(status, { "Content-Type": "text/plain" });
        res.end("blocked");
      });
      const error = await expectExtractionError(
        createProvider(httpServer.port).extract({ url: new URL("https://x.com/u/status/1"), timeoutMs: 5_000 }),
      );
      expect(error.code, `status ${status}`).toBe("EXTRACTION_FAILED");
      expect(error.retryable, `status ${status}`).toBe(retryable);
    }
  });

  it("reports FILE_TOO_LARGE when the offered video exceeds the size limit", async () => {
    const httpServer = await server((req, res) => {
      if (req.method === "GET" && req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(downloaderPage(httpServer.port));
        return;
      }
      if (req.method === "POST") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(resultPage(`http://${TEST_CDN_HOST}:${httpServer.port}/huge.mp4`));
        return;
      }
      res.writeHead(200, { "Content-Type": "video/mp4" });
      res.end(Buffer.alloc(4096, 1));
    });
    const error = await expectExtractionError(
      createProvider(httpServer.port, { maxMediaBytes: 100 }).extract({
        url: new URL("https://x.com/u/status/1"),
        timeoutMs: 5_000,
      }),
    );
    expect(error.code).toBe("FILE_TOO_LARGE");
  });

  it("rejects a malicious result page pointing at a private address", async () => {
    const httpServer = await server((req, res) => {
      if (req.method === "GET" && req.url === "/") {
        res.writeHead(200, { "Content-Type": "text/html" });
        res.end(downloaderPage(httpServer.port));
        return;
      }
      res.writeHead(200, { "Content-Type": "text/html" });
      res.end(resultPage("http://169.254.169.254/latest/meta-data/video.mp4"));
    });
    const error = await expectExtractionError(
      createProvider(httpServer.port).extract({ url: new URL("https://x.com/u/status/1"), timeoutMs: 5_000 }),
    );
    expect(error.code).toBe("UNSAFE_URL");
  });

  it("never contacts the downloader for non-X URLs", async () => {
    const httpServer = await server((_req, res) => {
      res.writeHead(500);
      res.end();
    });
    let called = false;
    const spyHttp: SafeHttpClient = {
      request: async () => {
        called = true;
        throw new Error("should not be called");
      },
    };
    const provider = new SsstwitterProvider(spyHttp, {
      baseUrl: `http://${TEST_HOST}:${httpServer.port}/`,
      maxMediaBytes: 1000,
      timeoutMs: 1_000,
    });
    expect(await provider.extract({ url: new URL("https://example.com/a.gif"), timeoutMs: 1_000 })).toBeNull();
    expect(called).toBe(false);
  });
});
