import { describe, expect, it } from "vitest";
import {
  ACCEPTED_SOURCE_EXTENSIONS,
  ACCEPTED_SOURCE_MIME_TYPES,
  CONVERSION_STATUSES,
  DEFAULT_EXPIRY_MS,
  RETENTION,
  STICKER_SPEC,
  UPLOAD_LIMITS,
  conversionJobSchema,
  conversionStatusSchema,
  detectSourceFormat,
  getFileExtension,
  isAnimatedPng,
  isTerminalConversionStatus,
  isWithinStickerLimits,
  sanitizeFilename,
} from "./index";

function bytes(...values: number[]): Uint8Array {
  return Uint8Array.from(values);
}

function ascii(text: string): Uint8Array {
  return Uint8Array.from([...text].map((char) => char.charCodeAt(0)));
}

function pngChunk(type: string, dataLength = 0): Uint8Array {
  const header = new Uint8Array(8);
  const length = dataLength;
  header[0] = (length >>> 24) & 0xff;
  header[1] = (length >>> 16) & 0xff;
  header[2] = (length >>> 8) & 0xff;
  header[3] = length & 0xff;
  header.set(ascii(type), 4);
  return new Uint8Array([...header, ...new Uint8Array(dataLength), ...new Uint8Array(4)]);
}

const PNG_SIGNATURE = bytes(0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a);

describe("sticker contract constants", () => {
  it("locks the WhatsApp limits", () => {
    expect(STICKER_SPEC.width).toBe(512);
    expect(STICKER_SPEC.height).toBe(512);
    expect(STICKER_SPEC.maxBytes).toBe(500 * 1024);
    expect(STICKER_SPEC.maxDurationSeconds).toBe(10);
    expect(STICKER_SPEC.container).toBe("webp");
    expect(STICKER_SPEC.contentType).toBe("image/webp");
  });

  it("retains stickers but expires temporary assets in 24h by default", () => {
    expect(RETENTION.temporaryAssetHours).toBe(24);
    expect(RETENTION.abandonedJobHours).toBe(24);
    expect(DEFAULT_EXPIRY_MS).toBe(24 * 60 * 60 * 1000);
  });

  it("exposes every required endpoint input format", () => {
    expect(ACCEPTED_SOURCE_EXTENSIONS).toEqual(["mp4", "webm", "gif", "apng"]);
    expect(ACCEPTED_SOURCE_MIME_TYPES).toEqual(
      expect.arrayContaining(["video/mp4", "video/webm", "image/gif", "image/apng"]),
    );
    expect(UPLOAD_LIMITS.maxSourceBytes).toBeGreaterThan(0);
  });

  it("validates sticker output dimensions, size and duration", () => {
    expect(
      isWithinStickerLimits({ width: 512, height: 512, bytes: 500 * 1024, durationSeconds: 10 }),
    ).toBe(true);
    expect(
      isWithinStickerLimits({ width: 512, height: 512, bytes: 500 * 1024 + 1, durationSeconds: 5 }),
    ).toBe(false);
    expect(
      isWithinStickerLimits({ width: 512, height: 512, bytes: 1000, durationSeconds: 10.2 }),
    ).toBe(false);
    expect(isWithinStickerLimits({ width: 511, height: 512, bytes: 1000, durationSeconds: 5 })).toBe(false);
    expect(isWithinStickerLimits({ width: 512, height: 512, bytes: 0, durationSeconds: 5 })).toBe(false);
  });
});

describe("detectSourceFormat", () => {
  it("detects GIF87a and GIF89a", () => {
    expect(detectSourceFormat(ascii("GIF89a......"))).toBe("gif");
    expect(detectSourceFormat(ascii("GIF87a......"))).toBe("gif");
    expect(detectSourceFormat(ascii("GIF88a......"))).toBeNull();
  });

  it("detects WebM/EBML headers", () => {
    expect(detectSourceFormat(bytes(0x1a, 0x45, 0xdf, 0xa3, 0x9f, 0x42))).toBe("webm");
  });

  it("detects MP4/ISO-BMFF brands via the ftyp box", () => {
    const mp4 = new Uint8Array([0, 0, 0, 0x18, ...ascii("ftypisom"), 0, 0, 0, 0]);
    expect(detectSourceFormat(mp4)).toBe("mp4");
    const webmNamedAsMp4 = ascii("not-an-mp4-file");
    expect(detectSourceFormat(webmNamedAsMp4)).toBeNull();
  });

  it("accepts PNG only when it is an animated PNG (acTL before IDAT)", () => {
    const apng = Uint8Array.from([
      ...PNG_SIGNATURE,
      ...pngChunk("IHDR"),
      ...pngChunk("acTL"),
      ...pngChunk("IDAT"),
      ...pngChunk("IEND"),
    ]);
    expect(isAnimatedPng(apng)).toBe(true);
    expect(detectSourceFormat(apng)).toBe("apng");

    const staticPng = Uint8Array.from([
      ...PNG_SIGNATURE,
      ...pngChunk("IHDR"),
      ...pngChunk("IDAT"),
      ...pngChunk("IEND"),
    ]);
    expect(isAnimatedPng(staticPng)).toBe(false);
    expect(detectSourceFormat(staticPng)).toBeNull();
  });

  it("does not treat acTL-like bytes inside unknown or text chunks as animation control", () => {
    const spoofed = Uint8Array.from([
      ...PNG_SIGNATURE,
      ...pngChunk("tEXt", 12),
      ...pngChunk("IDAT"),
      ...pngChunk("IEND"),
    ]);
    expect(isAnimatedPng(spoofed)).toBe(false);
    // A raw marker without valid chunk framing is not accepted.
    expect(isAnimatedPng(bytes(...PNG_SIGNATURE, ...ascii("....acTL....")))).toBe(false);
  });

  it("rejects empty and unknown bytes", () => {
    expect(detectSourceFormat(new Uint8Array())).toBeNull();
    expect(detectSourceFormat(ascii("<html>hello</html>"))).toBeNull();
    expect(detectSourceFormat(bytes(0x00, 0x01, 0x02, 0x03))).toBeNull();
  });
});

describe("sanitizeFilename", () => {
  it("strips directories on both platforms", () => {
    expect(sanitizeFilename("../../etc/passwd")).toBe("passwd");
    expect(sanitizeFilename("C:\\Users\\me\\Videos\\funny cat.mp4")).toBe("funny_cat.mp4");
    expect(sanitizeFilename("/var/tmp/.hidden/file.webm")).toBe("file.webm");
    expect(sanitizeFilename("..\\..\\evil.gif")).toBe("evil.gif");
  });

  it("keeps a simple, safe filename intact", () => {
    expect(sanitizeFilename("dance_move-v2.webp")).toBe("dance_move-v2.webp");
    expect(sanitizeFilename("clip (1).mp4")).toBe("clip_1.mp4");
  });

  it("removes control, invisible and bidi characters", () => {
    const input = "bad\u0000name\u001b[31m\u202egnp.exe\u200b.mp4";
    const result = sanitizeFilename(input);
    expect(result).not.toMatch(/[\u0000-\u001f\u200b-\u200f\u202a-\u202e]/);
    expect(result.endsWith(".mp4")).toBe(true);
  });

  it("collapses dot runs so traversal tokens cannot survive", () => {
    const result = sanitizeFilename("a....b...c.gif");
    expect(result).toBe("a.b.c.gif");
    expect(sanitizeFilename("....")).toBe("file");
    expect(sanitizeFilename("")).toBe("file");
    expect(sanitizeFilename(undefined)).toBe("file");
    expect(sanitizeFilename(42)).toBe("file");
  });

  it("avoids reserved Windows device names", () => {
    expect(sanitizeFilename("CON.mp4")).toBe("_CON.mp4");
    expect(sanitizeFilename("nul.gif")).toBe("_nul.gif");
    expect(sanitizeFilename("com1")).toBe("_com1");
    expect(sanitizeFilename("console.mp4")).toBe("console.mp4");
  });

  it("bounds the output length while keeping the extension", () => {
    const long = `${"a".repeat(300)}.mp4`;
    const result = sanitizeFilename(long, 80);
    expect(result.length).toBeLessThanOrEqual(80);
    expect(result.endsWith(".mp4")).toBe(true);
    expect(result).toContain("~");
  });

  it("extracts lowercase extensions safely", () => {
    expect(getFileExtension("CLIP.MP4")).toBe("mp4");
    expect(getFileExtension("archive.tar.GIF")).toBe("gif");
    expect(getFileExtension(".hidden")).toBe("");
    expect(getFileExtension("noext")).toBe("");
    expect(getFileExtension("trailing.")).toBe("");
  });
});

describe("conversion schemas", () => {
  it("accepts the documented lifecycle statuses", () => {
    for (const status of ["pending", "queued", "processing", "completed", "failed", "expired"]) {
      expect(conversionStatusSchema.parse(status)).toBe(status);
    }
    expect(CONVERSION_STATUSES).toHaveLength(6);
    expect(isTerminalConversionStatus("completed")).toBe(true);
    expect(isTerminalConversionStatus("failed")).toBe(true);
    expect(isTerminalConversionStatus("expired")).toBe(true);
    expect(isTerminalConversionStatus("processing")).toBe(false);
  });

  it("rejects unknown statuses and malformed job payloads", () => {
    expect(conversionStatusSchema.safeParse("done").success).toBe(false);
    const valid = {
      conversionId: "3f0c1a2b-4d5e-4f60-8a7b-9c0d1e2f3a4b",
      sourceKey: "conversions/3f0c1a2b-4d5e-4f60-8a7b-9c0d1e2f3a4b/source/source.mp4",
      sourceFormat: "mp4",
      trimToSeconds: 10,
    };
    expect(conversionJobSchema.safeParse(valid).success).toBe(true);
    expect(conversionJobSchema.safeParse({ ...valid, conversionId: "../x" }).success).toBe(false);
    expect(conversionJobSchema.safeParse({ ...valid, sourceFormat: "avi" }).success).toBe(false);
    expect(conversionJobSchema.safeParse({ ...valid, sourceKey: "../escape.mp4" }).success).toBe(false);
    expect(conversionJobSchema.safeParse({ ...valid, trimToSeconds: 0 }).success).toBe(false);
  });
});
