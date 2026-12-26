import { mkdir, mkdtemp, readFile, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterAll, beforeAll, describe, expect, it } from "vitest";
import { ExtractionError, type ExtractedMedia, type ExtractionService } from "@whatsapp-sticker/backend/extraction";
import { getFfmpegBinaries } from "./binaries";
import { ExtractLocalError, parseExtractLocalArgs, runExtractLocal } from "./extract-local";
import { runFfmpeg } from "./ffmpeg";
import { parseWebp } from "./webp";

describe("parseExtractLocalArgs", () => {
  it("parses a URL with defaults", () => {
    expect(parseExtractLocalArgs(["https://example.com/cat.gif"])).toEqual({
      ok: true,
      args: { url: "https://example.com/cat.gif", trimSeconds: 10, json: false },
    });
  });

  it("accepts --out, --trim, --json and a leading -- from package managers", () => {
    expect(parseExtractLocalArgs(["--", "https://x.com/u/status/1", "--out", "out/sticker.webp", "--trim", "4.5", "--json"])).toEqual({
      ok: true,
      args: { url: "https://x.com/u/status/1", outPath: "out/sticker.webp", trimSeconds: 4.5, json: true },
    });
  });

  it("reports help requests", () => {
    expect(parseExtractLocalArgs(["--help"])).toEqual({ ok: false, error: "", help: true });
    expect(parseExtractLocalArgs(["-h"])).toEqual({ ok: false, error: "", help: true });
  });

  it("rejects missing, extra or malformed arguments", () => {
    expect(parseExtractLocalArgs([])).toMatchObject({ ok: false, error: /link is required/i });
    expect(parseExtractLocalArgs(["https://a.example/x", "https://b.example/y"])).toMatchObject({
      ok: false,
      error: /one link/i,
    });
    expect(parseExtractLocalArgs(["https://a.example/x", "--bogus"])).toMatchObject({ ok: false, error: /Unknown option/ });
    expect(parseExtractLocalArgs(["https://a.example/x", "--out"])).toMatchObject({ ok: false, error: /Missing value/ });
    expect(parseExtractLocalArgs(["https://a.example/x", "--out", "--json"])).toMatchObject({
      ok: false,
      error: /Missing value/,
    });
    for (const badTrim of ["0", "-2", "11", "abc", "NaN"]) {
      expect(parseExtractLocalArgs(["https://a.example/x", "--trim", badTrim]), badTrim).toMatchObject({
        ok: false,
        error: /--trim/,
      });
    }
  });
});

describe("runExtractLocal", () => {
  let tmpRoot: string;
  let gifBytes: Uint8Array;

  beforeAll(async () => {
    tmpRoot = await mkdtemp(path.join(os.tmpdir(), "wa-extract-local-test-"));
    const { ffmpegPath } = getFfmpegBinaries();
    const gifPath = path.join(tmpRoot, "fixture.gif");
    const generated = await runFfmpeg(
      ffmpegPath,
      [
        "-hide_banner", "-nostdin", "-y", "-v", "error",
        "-f", "lavfi", "-i", "testsrc2=size=96x96:rate=8:duration=1,format=rgb24",
        "-c:v", "gif",
        gifPath,
      ],
      { timeoutMs: 60_000 },
    );
    expect(generated.exitCode).toBe(0);
    gifBytes = new Uint8Array(await readFile(gifPath));
  });

  afterAll(async () => {
    await rm(tmpRoot, { recursive: true, force: true, maxRetries: 5, retryDelay: 100 });
  });

  function fakeExtractor(overrides: Partial<ExtractedMedia> = {}): Pick<ExtractionService, "extract"> {
    return {
      extract: async () => ({
        bytes: gifBytes,
        contentType: "image/gif",
        sourceFormat: "gif",
        sourcePlatform: "direct",
        sourceUrl: "https://example.com/cat.gif",
        ...overrides,
      }),
    };
  }

  function collectingLog(): { lines: string[]; log: (line: string) => void } {
    const lines: string[] = [];
    return { lines, log: (line) => lines.push(line) };
  }

  it("extracts, converts and saves a sticker without Redis, BullMQ or Postgres", async () => {
    const { lines, log } = collectingLog();
    const outDir = path.join(tmpRoot, "out-default");

    const summary = await runExtractLocal({
      url: "https://example.com/cat.gif",
      outPath: "my-sticker.webp",
      cwd: outDir,
      extractor: fakeExtractor(),
      log,
      env: { ...process.env },
    });

    expect(summary.outputPath).toBe(path.resolve(outDir, "my-sticker.webp"));
    expect(summary).toMatchObject({
      url: "https://example.com/cat.gif",
      sourceFormat: "gif",
      sourcePlatform: "direct",
      sourceBytes: gifBytes.byteLength,
      width: 512,
      height: 512,
    });
    expect(summary.sizeBytes).toBeGreaterThan(0);
    expect(summary.sizeBytes).toBeLessThanOrEqual(500 * 1024);
    expect(summary.durationSeconds).toBeGreaterThan(0.8);
    expect(summary.durationSeconds).toBeLessThanOrEqual(10);
    expect(summary.frameCount).toBeGreaterThanOrEqual(2);
    expect(summary.attempts).toBeGreaterThanOrEqual(1);

    const written = new Uint8Array(await readFile(summary.outputPath));
    expect(written.byteLength).toBe(summary.sizeBytes);
    const info = parseWebp(written);
    expect(info.isAnimated).toBe(true);
    expect(info.width).toBe(512);
    expect(info.height).toBe(512);
    expect(info.loopCount).toBe(0);
    expect(info.frameCount).toBe(summary.frameCount);

    expect(lines.some((line) => line.includes("Extracting from https://example.com/cat.gif"))).toBe(true);
    expect(lines.some((line) => line.includes("attempt #1"))).toBe(true);
    expect(lines.some((line) => line.includes("Saved"))).toBe(true);
    expect(JSON.parse(JSON.stringify(summary))).toEqual(summary);
  });

  it("uses the default file name in the working directory when --out is omitted", async () => {
    const cwd = path.join(tmpRoot, "out-cwd");
    const summary = await runExtractLocal({
      url: "https://example.com/cat.gif",
      cwd,
      trimSeconds: 5,
      extractor: fakeExtractor(),
      log: () => undefined,
    });
    expect(path.basename(summary.outputPath)).toMatch(/^whatsapp-sticker-[0-9a-f]{8}\.webp$/);
    expect(path.dirname(summary.outputPath)).toBe(path.resolve(cwd));
    expect((await readFile(summary.outputPath)).byteLength).toBe(summary.sizeBytes);
  });

  it("maps extraction errors to ExtractLocalError with their API code", async () => {
    const extractor: Pick<ExtractionService, "extract"> = {
      extract: async () => {
        throw new ExtractionError("UNSAFE_URL", "The link points to a private or reserved network address");
      },
    };
    await expect(
      runExtractLocal({ url: "http://127.0.0.1/secret", extractor, log: () => undefined, cwd: tmpRoot }),
    ).rejects.toMatchObject({ name: "ExtractLocalError", code: "UNSAFE_URL", message: /private or reserved/ });

    const rateLimited: Pick<ExtractionService, "extract"> = {
      extract: async () => {
        throw new ExtractionError("EXTRACTION_FAILED", "The downloader service is rate limiting requests", {
          retryable: true,
        });
      },
    };
    const error = await runExtractLocal({
      url: "https://x.com/u/status/1",
      extractor: rateLimited,
      log: () => undefined,
      cwd: tmpRoot,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ExtractLocalError);
    expect((error as ExtractLocalError).code).toBe("EXTRACTION_FAILED");
  });

  it("rejects empty or non-animation downloads before touching FFmpeg", async () => {
    await expect(
      runExtractLocal({
        url: "https://example.com/empty.gif",
        extractor: fakeExtractor({ bytes: new Uint8Array(0) }),
        log: () => undefined,
        cwd: tmpRoot,
      }),
    ).rejects.toMatchObject({ code: "EXTRACTION_FAILED" });

    await expect(
      runExtractLocal({
        url: "https://example.com/page.html",
        extractor: fakeExtractor({ bytes: new TextEncoder().encode("<html>not an animation</html>") }),
        log: () => undefined,
        cwd: tmpRoot,
      }),
    ).rejects.toMatchObject({ code: "UNSUPPORTED_FORMAT" });
  });

  it("validates EXTRACTION_THIRD_PARTY_BASE_URL before doing any work", async () => {
    await expect(
      runExtractLocal({
        url: "https://example.com/cat.gif",
        env: { EXTRACTION_THIRD_PARTY_BASE_URL: "ftp://downloader.example/" },
        log: () => undefined,
        cwd: tmpRoot,
      }),
    ).rejects.toMatchObject({ code: "INVALID_URL", message: /http\(s\) URL/ });
  });

  it("reports unwritable output paths as INTERNAL_ERROR", async () => {
    // Pointing --out at an existing directory makes the final write fail.
    const outDir = path.join(tmpRoot, "out-cwd");
    await mkdir(outDir, { recursive: true });
    const error = await runExtractLocal({
      url: "https://example.com/cat.gif",
      outPath: ".",
      cwd: outDir,
      extractor: fakeExtractor(),
      log: () => undefined,
    }).catch((caught: unknown) => caught);
    expect(error).toBeInstanceOf(ExtractLocalError);
    expect((error as ExtractLocalError).code).toBe("INTERNAL_ERROR");
  });
});
