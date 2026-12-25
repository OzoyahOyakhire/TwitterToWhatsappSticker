import { describe, expect, it } from "vitest";
import {
  MAX_DURATION_TOLERANCE_SECONDS,
  WebpParseError,
  inspectStickerWebp,
  parseWebp,
  type WebpInfo,
} from "./webp";

function asciiBytes(text: string): Uint8Array {
  return Uint8Array.from([...text].map((char) => char.charCodeAt(0)));
}

function concat(...parts: Uint8Array[]): Uint8Array {
  const total = parts.reduce((sum, part) => sum + part.byteLength, 0);
  const out = new Uint8Array(total);
  let offset = 0;
  for (const part of parts) {
    out.set(part, offset);
    offset += part.byteLength;
  }
  return out;
}

function u16le(value: number): Uint8Array {
  return Uint8Array.from([value & 0xff, (value >>> 8) & 0xff]);
}

function u24le(value: number): Uint8Array {
  return Uint8Array.from([value & 0xff, (value >>> 8) & 0xff, (value >>> 16) & 0xff]);
}

function u32le(value: number): Uint8Array {
  return Uint8Array.from([
    value & 0xff,
    (value >>> 8) & 0xff,
    (value >>> 16) & 0xff,
    (value >>> 24) & 0xff,
  ]);
}

/** Build a RIFF chunk with the declared (unpadded) size and its pad byte. */
function chunk(fourcc: string, payload: Uint8Array): Uint8Array {
  const header = concat(asciiBytes(fourcc), u32le(payload.byteLength));
  return payload.byteLength % 2 === 0 ? concat(header, payload) : concat(header, payload, new Uint8Array(1));
}

/** Build a chunk whose declared size is larger than the bytes it carries. */
function brokenChunk(fourcc: string, declaredSize: number, payload: Uint8Array): Uint8Array {
  return concat(asciiBytes(fourcc), u32le(declaredSize), payload);
}

function webpFile(...chunks: Uint8Array[]): Uint8Array {
  const body = concat(asciiBytes("WEBP"), ...chunks);
  return concat(asciiBytes("RIFF"), u32le(body.byteLength), body);
}

function vp8x(flags: number, width: number, height: number): Uint8Array {
  const payload = new Uint8Array(10);
  payload[0] = flags;
  payload.set(u24le(width - 1), 4);
  payload.set(u24le(height - 1), 7);
  return chunk("VP8X", payload);
}

function anim(loopCount: number): Uint8Array {
  const payload = new Uint8Array(6);
  payload.set([0x11, 0x22, 0x33, 0x44], 0);
  payload.set(u16le(loopCount), 4);
  return chunk("ANIM", payload);
}

function alph(size = 26): Uint8Array {
  return chunk("ALPH", new Uint8Array(size));
}

function vp8Frame(size = 210): Uint8Array {
  return chunk("VP8 ", new Uint8Array(size));
}

function vp8lFrame(size = 8): Uint8Array {
  const payload = new Uint8Array(size);
  payload[0] = 0x2f;
  return chunk("VP8L", payload);
}

function anmf(durationMs: number, subChunks: Uint8Array[], width = 512, height = 512): Uint8Array {
  const header = new Uint8Array(16);
  header.set(u24le(0), 0);
  header.set(u24le(0), 3);
  header.set(u24le(width - 1), 6);
  header.set(u24le(height - 1), 9);
  header.set(u24le(durationMs), 12);
  header[15] = 0;
  return chunk("ANMF", concat(header, ...subChunks));
}

/** Minimal (not decodable) VP8 keyframe header that carries canvas dimensions. */
function vp8Bitstream(width: number, height: number): Uint8Array {
  const payload = new Uint8Array(10);
  payload[3] = 0x9d;
  payload[4] = 0x01;
  payload[5] = 0x2a;
  payload.set(u16le(width), 6);
  payload.set(u16le(height), 8);
  return chunk("VP8 ", payload);
}

function vp8lBitstream(width: number, height: number): Uint8Array {
  const bits = ((width - 1) & 0x3fff) | (((height - 1) & 0x3fff) << 14);
  const payload = concat(Uint8Array.from([0x2f]), u32le(bits));
  return chunk("VP8L", payload);
}

function animatedWebp(options: { durations?: number[]; alphaFrames?: number[]; flags?: number } = {}): Uint8Array {
  const durations = options.durations ?? [100, 150];
  const alphaFrames = options.alphaFrames ?? [0, 1];
  const flags = options.flags ?? 0x12;
  const frames = durations.map((duration, index) => {
    const frameChunks = alphaFrames.includes(index) ? [alph(), vp8Frame()] : [vp8Frame()];
    return anmf(duration, frameChunks);
  });
  return webpFile(vp8x(flags, 512, 512), anim(0), ...frames);
}

function corruptWebp(): Uint8Array {
  return concat(asciiBytes("RIFF"), u32le(999), asciiBytes("WEBP"));
}

function expectParseError(bytes: Uint8Array, messagePart?: string): void {
  let thrown: unknown;
  try {
    parseWebp(bytes);
  } catch (error) {
    thrown = error;
  }
  expect(thrown).toBeInstanceOf(WebpParseError);
  if (messagePart) expect((thrown as Error).message).toContain(messagePart);
}

describe("parseWebp", () => {
  it("reads an animated WebP with alpha", () => {
    // The parser does not decode VP8 data; the frame bitstream chunk only has to exist.
    const bytes = animatedWebp();
    const info: WebpInfo = parseWebp(bytes);

    expect(info.sizeBytes).toBe(bytes.byteLength);
    expect(info.hasVp8x).toBe(true);
    expect(info.width).toBe(512);
    expect(info.height).toBe(512);
    expect(info.animationFlag).toBe(true);
    expect(info.alphaFlag).toBe(true);
    expect(info.hasAnimChunk).toBe(true);
    expect(info.loopCount).toBe(0);
    expect(info.frameCount).toBe(2);
    expect(info.animationDurationMs).toBe(250);
    expect(info.hasAlphChunk).toBe(true);
    expect(info.hasImageBitstream).toBe(true);
    expect(info.isAnimated).toBe(true);
  });

  it("reads the ANIM loop count as an unsigned 16-bit value", () => {
    const bytes = webpFile(vp8x(0x12, 512, 512), anim(300), anmf(100, [vp8Frame()]), anmf(100, [vp8Frame()]));
    expect(parseWebp(bytes).loopCount).toBe(300);
  });

  it("detects alpha in any frame, not only the first", () => {
    const bytes = animatedWebp({ alphaFrames: [1] });
    expect(parseWebp(bytes).hasAlphChunk).toBe(true);
  });

  it("treats a static lossy WebP as not animated and reads VP8 dimensions", () => {
    const bytes = webpFile(vp8Bitstream(512, 512));
    const info = parseWebp(bytes);

    expect(info.hasVp8x).toBe(false);
    expect(info.width).toBe(512);
    expect(info.height).toBe(512);
    expect(info.frameCount).toBe(0);
    expect(info.hasImageBitstream).toBe(true);
    expect(info.isAnimated).toBe(false);
  });

  it("reads dimensions from a lossless VP8L bitstream", () => {
    const bytes = webpFile(vp8lBitstream(512, 512));
    const info = parseWebp(bytes);

    expect(info.width).toBe(512);
    expect(info.height).toBe(512);
    expect(info.isAnimated).toBe(false);
  });

  it("prefers VP8X canvas dimensions over bitstream dimensions", () => {
    const bytes = webpFile(vp8x(0x10, 512, 512), alph(), vp8Bitstream(320, 240));
    const info = parseWebp(bytes);

    expect(info.width).toBe(512);
    expect(info.height).toBe(512);
    expect(info.hasAlphChunk).toBe(true);
    expect(info.isAnimated).toBe(false);
  });

  it("rejects files that are too short", () => {
    expectParseError(new Uint8Array(4), "too short");
  });

  it("rejects non-RIFF and non-WEBP files", () => {
    expectParseError(concat(asciiBytes("RIFX"), u32le(4), asciiBytes("WEBP")), "RIFF");
    expectParseError(concat(asciiBytes("RIFF"), u32le(4), asciiBytes("WAVE")), "WEBP");
  });

  it("rejects a RIFF size that does not match the file length", () => {
    const bytes = animatedWebp();
    const corrupted = bytes.slice();
    corrupted.set(u32le(bytes.byteLength), 4);
    expectParseError(corrupted, "does not match");
  });

  it("rejects a chunk that runs past the end of the file", () => {
    const body = concat(asciiBytes("WEBP"), brokenChunk("VP8X", 100, new Uint8Array(4)));
    const bytes = concat(asciiBytes("RIFF"), u32le(body.byteLength), body);
    expectParseError(bytes, "extends past");
  });

  it("rejects an odd-sized final chunk without its padding byte", () => {
    const body = concat(asciiBytes("WEBP"), asciiBytes("ALPH"), u32le(1), new Uint8Array(1));
    const bytes = concat(asciiBytes("RIFF"), u32le(body.byteLength), body);
    expectParseError(bytes, "padding");
  });

  it("rejects duplicate VP8X chunks", () => {
    expectParseError(webpFile(vp8x(0x02, 512, 512), vp8x(0x02, 512, 512)), "Duplicate VP8X");
  });

  it("rejects a truncated VP8X chunk", () => {
    expectParseError(webpFile(chunk("VP8X", new Uint8Array(9))), "too short");
  });

  it("rejects an ANMF frame that is too short", () => {
    expectParseError(webpFile(vp8x(0x12, 512, 512), anim(0), chunk("ANMF", new Uint8Array(15))), "ANMF");
  });

  it("rejects an ANMF frame without an image bitstream", () => {
    expectParseError(webpFile(vp8x(0x12, 512, 512), anim(0), anmf(100, [alph()])), "bitstream");
  });

  it("rejects an ANMF sub-chunk that runs past its frame", () => {
    const header = new Uint8Array(16);
    header.set(u24le(100), 12);
    const frame = chunk("ANMF", concat(header, brokenChunk("VP8 ", 500, new Uint8Array(2))));
    expectParseError(webpFile(vp8x(0x12, 512, 512), anim(0), frame), "sub-chunk");
  });

  it("ignores unknown chunks", () => {
    const bytes = webpFile(
      vp8x(0x12, 512, 512),
      chunk("EXIF", new Uint8Array(7)),
      anim(0),
      anmf(100, [vp8lFrame()]),
      anmf(100, [vp8Frame()]),
    );
    expect(parseWebp(bytes).isAnimated).toBe(true);
  });
});

describe("inspectStickerWebp", () => {
  it("accepts an animated 512x512 sticker with alpha", () => {
    const result = inspectStickerWebp(animatedWebp(), { alphaRequired: true });

    expect(result.ok).toBe(true);
    if (!result.ok) return;
    expect(result.durationSeconds).toBeCloseTo(0.25, 5);
    expect(result.info.frameCount).toBe(2);
  });

  it("accepts an opaque animated sticker when alpha is not required", () => {
    const result = inspectStickerWebp(animatedWebp({ flags: 0x02, alphaFrames: [] }), { alphaRequired: false });
    expect(result.ok).toBe(true);
  });

  it("reports STICKER_TOO_LARGE before any structural checks", () => {
    const bytes = animatedWebp();
    const result = inspectStickerWebp(bytes, { alphaRequired: true, maxBytes: bytes.byteLength - 1 });
    expect(result).toMatchObject({ ok: false, code: "STICKER_TOO_LARGE" });
  });

  it("rejects empty output", () => {
    const result = inspectStickerWebp(new Uint8Array(0), { alphaRequired: false });
    expect(result).toMatchObject({ ok: false, code: "CONVERSION_FAILED" });
  });

  it("rejects corrupt WebP output", () => {
    const result = inspectStickerWebp(corruptWebp(), { alphaRequired: false });
    expect(result).toMatchObject({ ok: false, code: "CONVERSION_FAILED" });
    if (result.ok) return;
    expect(result.details).toMatchObject({ reason: expect.stringContaining("does not match") });
  });

  it("rejects the wrong canvas size", () => {
    const bytes = webpFile(vp8x(0x12, 500, 500), anim(0), anmf(100, [vp8Frame()]), anmf(100, [vp8Frame()]));
    const result = inspectStickerWebp(bytes, { alphaRequired: false });
    expect(result).toMatchObject({ ok: false, code: "CONVERSION_FAILED" });
  });

  it("reports NOT_ANIMATED for a static image", () => {
    const bytes = webpFile(vp8x(0x10, 512, 512), alph(), vp8Bitstream(512, 512));
    expect(inspectStickerWebp(bytes, { alphaRequired: false })).toMatchObject({ ok: false, code: "NOT_ANIMATED" });
  });

  it("reports NOT_ANIMATED when the animation flag is missing", () => {
    const bytes = webpFile(vp8x(0x10, 512, 512), anim(0), anmf(100, [vp8Frame()]), anmf(100, [vp8Frame()]));
    expect(inspectStickerWebp(bytes, { alphaRequired: false })).toMatchObject({ ok: false, code: "NOT_ANIMATED" });
  });

  it("reports NOT_ANIMATED when the ANIM chunk is missing", () => {
    const bytes = webpFile(vp8x(0x12, 512, 512), anmf(100, [vp8Frame()]), anmf(100, [vp8Frame()]));
    expect(inspectStickerWebp(bytes, { alphaRequired: false })).toMatchObject({ ok: false, code: "NOT_ANIMATED" });
  });

  it("reports NOT_ANIMATED for a single-frame animation", () => {
    const bytes = webpFile(vp8x(0x12, 512, 512), anim(0), anmf(100, [vp8Frame()]));
    expect(inspectStickerWebp(bytes, { alphaRequired: false })).toMatchObject({ ok: false, code: "NOT_ANIMATED" });
  });

  it("reports NOT_ANIMATED when every frame has zero duration", () => {
    const bytes = animatedWebp({ durations: [0, 0] });
    expect(inspectStickerWebp(bytes, { alphaRequired: false })).toMatchObject({ ok: false, code: "NOT_ANIMATED" });
  });

  it("accepts a duration at the limit plus millisecond rounding tolerance", () => {
    const bytes = animatedWebp({ durations: [5025, 5025] });
    expect(inspectStickerWebp(bytes, { alphaRequired: false }).ok).toBe(true);
  });

  it("rejects a duration beyond the rounding tolerance", () => {
    const bytes = animatedWebp({ durations: [5030, 5030] });
    expect(inspectStickerWebp(bytes, { alphaRequired: false })).toMatchObject({
      ok: false,
      code: "CONVERSION_FAILED",
    });
    expect(MAX_DURATION_TOLERANCE_SECONDS).toBeLessThan(0.1);
  });

  it("rejects output that lost required alpha", () => {
    expect(
      inspectStickerWebp(animatedWebp({ flags: 0x02, alphaFrames: [] }), { alphaRequired: true }),
    ).toMatchObject({ ok: false, code: "CONVERSION_FAILED" });

    // VP8X advertises alpha but no frame carries an ALPH chunk.
    expect(
      inspectStickerWebp(animatedWebp({ flags: 0x12, alphaFrames: [] }), { alphaRequired: true }),
    ).toMatchObject({ ok: false, code: "CONVERSION_FAILED" });
  });
});
