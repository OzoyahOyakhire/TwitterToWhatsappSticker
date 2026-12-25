import { STICKER_SPEC, type ApiErrorCode } from "@whatsapp-sticker/shared";

/**
 * The bundled FFmpeg build cannot decode animated WebP, so the worker verifies
 * its own output by walking the RIFF/WEBP container directly. This is a strict
 * structural check: dimensions, byte size, animation duration, frame count and
 * alpha presence.
 */

export class WebpParseError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "WebpParseError";
  }
}

export interface WebpInfo {
  sizeBytes: number;
  hasVp8x: boolean;
  width: number | null;
  height: number | null;
  animationFlag: boolean;
  alphaFlag: boolean;
  hasAnimChunk: boolean;
  loopCount: number | null;
  frameCount: number;
  animationDurationMs: number;
  /** True when any top-level `ALPH` chunk or any frame's nested `ALPH` chunk exists. */
  hasAlphChunk: boolean;
  hasImageBitstream: boolean;
  isAnimated: boolean;
}

function ascii(bytes: Uint8Array, offset: number, length: number): string {
  let out = "";
  for (let i = 0; i < length; i += 1) {
    out += String.fromCharCode(bytes[offset + i] ?? 0);
  }
  return out;
}

function readU16LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8);
}

function readU24LE(bytes: Uint8Array, offset: number): number {
  return (bytes[offset] ?? 0) | ((bytes[offset + 1] ?? 0) << 8) | ((bytes[offset + 2] ?? 0) << 16);
}

function readU32LE(bytes: Uint8Array, offset: number): number {
  return (
    ((bytes[offset] ?? 0) |
      ((bytes[offset + 1] ?? 0) << 8) |
      ((bytes[offset + 2] ?? 0) << 16) |
      ((bytes[offset + 3] ?? 0) << 24)) >>>
    0
  );
}

/**
 * Parse a WebP file. Throws `WebpParseError` for truncated, oversized or
 * structurally inconsistent containers.
 */
export function parseWebp(bytes: Uint8Array): WebpInfo {
  if (bytes.length < 12) throw new WebpParseError("File is too short to be a WebP");
  if (ascii(bytes, 0, 4) !== "RIFF") throw new WebpParseError("Missing RIFF header");
  if (ascii(bytes, 8, 4) !== "WEBP") throw new WebpParseError("Missing WEBP signature");
  const riffSize = readU32LE(bytes, 4);
  if (riffSize + 8 !== bytes.length) {
    throw new WebpParseError(`RIFF size ${riffSize + 8} does not match file length ${bytes.length}`);
  }

  let hasVp8x = false;
  let width: number | null = null;
  let height: number | null = null;
  let animationFlag = false;
  let alphaFlag = false;
  let hasAnimChunk = false;
  let loopCount: number | null = null;
  let frameCount = 0;
  let animationDurationMs = 0;
  let hasAlphChunk = false;
  let hasImageBitstream = false;
  let staticWidth: number | null = null;
  let staticHeight: number | null = null;

  let offset = 12;
  while (offset < bytes.length) {
    if (offset + 8 > bytes.length) throw new WebpParseError("Truncated chunk header");
    const fourcc = ascii(bytes, offset, 4);
    const size = readU32LE(bytes, offset + 4);
    const payloadStart = offset + 8;
    const payloadEnd = payloadStart + size;
    if (payloadEnd > bytes.length) {
      throw new WebpParseError(`Chunk ${JSON.stringify(fourcc)} extends past the end of the file`);
    }
    const paddedEnd = payloadEnd + (size & 1);
    if (paddedEnd > bytes.length) {
      throw new WebpParseError(`Chunk ${JSON.stringify(fourcc)} is missing its padding byte`);
    }
    offset = paddedEnd;

    switch (fourcc) {
      case "VP8X": {
        if (hasVp8x) throw new WebpParseError("Duplicate VP8X chunk");
        if (size < 10) throw new WebpParseError("VP8X chunk is too short");
        hasVp8x = true;
        const flags = bytes[payloadStart] ?? 0;
        alphaFlag = (flags & 0x10) !== 0;
        animationFlag = (flags & 0x02) !== 0;
        width = readU24LE(bytes, payloadStart + 4) + 1;
        height = readU24LE(bytes, payloadStart + 7) + 1;
        break;
      }
      case "ANIM": {
        if (size < 6) throw new WebpParseError("ANIM chunk is too short");
        hasAnimChunk = true;
        // Background color is 4 bytes; loop count is a uint16 LE at payload + 4.
        if (loopCount === null) loopCount = readU16LE(bytes, payloadStart + 4);
        break;
      }
      case "ANMF": {
        if (size < 16) throw new WebpParseError("ANMF chunk is too short");
        frameCount += 1;
        // Frame duration is a 24-bit millisecond value at payload + 12.
        animationDurationMs += readU24LE(bytes, payloadStart + 12);

        let nested = payloadStart + 16;
        let frameHasBitstream = false;
        while (nested < payloadEnd) {
          if (nested + 8 > payloadEnd) throw new WebpParseError("Truncated ANMF sub-chunk header");
          const subFourcc = ascii(bytes, nested, 4);
          const subSize = readU32LE(bytes, nested + 4);
          const subStart = nested + 8;
          const subEnd = subStart + subSize;
          if (subEnd > payloadEnd) {
            throw new WebpParseError(`ANMF sub-chunk ${JSON.stringify(subFourcc)} extends past the frame`);
          }
          if (subFourcc === "ALPH") hasAlphChunk = true;
          if (subFourcc === "VP8 " || subFourcc === "VP8L") frameHasBitstream = true;
          // A padding byte belongs to the frame payload when present; tolerate a
          // final sub-chunk that ends exactly at the frame end without one.
          const next = subEnd + (subSize & 1);
          nested = next > payloadEnd ? payloadEnd : next;
        }
        if (!frameHasBitstream) throw new WebpParseError("ANMF frame does not contain an image bitstream");
        hasImageBitstream = true;
        break;
      }
      case "ALPH": {
        hasAlphChunk = true;
        break;
      }
      case "VP8 ": {
        if (
          size >= 10 &&
          (bytes[payloadStart + 3] ?? 0) === 0x9d &&
          (bytes[payloadStart + 4] ?? 0) === 0x01 &&
          (bytes[payloadStart + 5] ?? 0) === 0x2a
        ) {
          staticWidth = readU16LE(bytes, payloadStart + 6) & 0x3fff;
          staticHeight = readU16LE(bytes, payloadStart + 8) & 0x3fff;
        }
        hasImageBitstream = true;
        break;
      }
      case "VP8L": {
        if (size >= 5 && (bytes[payloadStart] ?? 0) === 0x2f) {
          const bits = readU32LE(bytes, payloadStart + 1);
          staticWidth = (bits & 0x3fff) + 1;
          staticHeight = ((bits >>> 14) & 0x3fff) + 1;
        }
        hasImageBitstream = true;
        break;
      }
      default:
        // EXIF, XMP , ICCP and unknown chunks do not affect the sticker contract.
        break;
    }
  }

  if (!hasVp8x) {
    width = staticWidth;
    height = staticHeight;
  }

  return {
    sizeBytes: bytes.length,
    hasVp8x,
    width,
    height,
    animationFlag,
    alphaFlag,
    hasAnimChunk,
    loopCount,
    frameCount,
    animationDurationMs,
    hasAlphChunk,
    hasImageBitstream,
    isAnimated: hasVp8x && animationFlag && hasAnimChunk && frameCount >= 2,
  };
}

/** Millisecond rounding in ANMF durations can add a few ms to the final frame. */
export const MAX_DURATION_TOLERANCE_SECONDS = 0.05;

export interface InspectStickerWebpOptions {
  /** The source is expected to carry transparency, so the output must keep it. */
  alphaRequired: boolean;
  maxBytes?: number;
  width?: number;
  height?: number;
  maxDurationSeconds?: number;
  durationToleranceSeconds?: number;
}

export type StickerInspection =
  | { ok: true; info: WebpInfo; durationSeconds: number }
  | { ok: false; code: ApiErrorCode; message: string; details?: Record<string, unknown> };

/** Check a candidate output against the WhatsApp sticker contract. */
export function inspectStickerWebp(bytes: Uint8Array, options: InspectStickerWebpOptions): StickerInspection {
  const maxBytes = options.maxBytes ?? STICKER_SPEC.maxBytes;
  const expectedWidth = options.width ?? STICKER_SPEC.width;
  const expectedHeight = options.height ?? STICKER_SPEC.height;
  const maxDurationSeconds = options.maxDurationSeconds ?? STICKER_SPEC.maxDurationSeconds;
  const tolerance = options.durationToleranceSeconds ?? MAX_DURATION_TOLERANCE_SECONDS;
  const sizeBytes = bytes.byteLength;

  if (sizeBytes === 0) {
    return { ok: false, code: "CONVERSION_FAILED", message: "The converted sticker file is empty" };
  }
  if (sizeBytes > maxBytes) {
    return {
      ok: false,
      code: "STICKER_TOO_LARGE",
      message: "The converted sticker is larger than the size limit",
      details: { sizeBytes, maxBytes },
    };
  }

  let info: WebpInfo;
  try {
    info = parseWebp(bytes);
  } catch (error) {
    if (error instanceof WebpParseError) {
      return {
        ok: false,
        code: "CONVERSION_FAILED",
        message: "The converted sticker is not a valid WebP file",
        details: { reason: error.message },
      };
    }
    throw error;
  }

  if (info.width !== expectedWidth || info.height !== expectedHeight) {
    return {
      ok: false,
      code: "CONVERSION_FAILED",
      message: "The converted sticker has unexpected dimensions",
      details: { width: info.width, height: info.height, expectedWidth, expectedHeight },
    };
  }

  if (!info.hasVp8x || !info.animationFlag || !info.hasAnimChunk || info.frameCount < 2) {
    return {
      ok: false,
      code: "NOT_ANIMATED",
      message: "The converted sticker is not animated",
      details: {
        frameCount: info.frameCount,
        hasVp8x: info.hasVp8x,
        animationFlag: info.animationFlag,
        hasAnimChunk: info.hasAnimChunk,
      },
    };
  }

  const durationSeconds = info.animationDurationMs / 1000;
  if (!(durationSeconds > 0)) {
    return {
      ok: false,
      code: "NOT_ANIMATED",
      message: "The converted sticker has no animation duration",
      details: { animationDurationMs: info.animationDurationMs },
    };
  }

  if (durationSeconds > maxDurationSeconds + tolerance) {
    return {
      ok: false,
      code: "CONVERSION_FAILED",
      message: "The converted sticker is longer than the allowed duration",
      details: { durationSeconds, maxDurationSeconds },
    };
  }

  if (!info.hasImageBitstream) {
    return { ok: false, code: "CONVERSION_FAILED", message: "The converted sticker does not contain any image data" };
  }

  const hasAlpha = info.alphaFlag && info.hasAlphChunk;
  if (options.alphaRequired && !hasAlpha) {
    return {
      ok: false,
      code: "CONVERSION_FAILED",
      message: "The converted sticker lost the transparency of the source media",
      details: { alphaFlag: info.alphaFlag, hasAlphChunk: info.hasAlphChunk },
    };
  }

  return { ok: true, info, durationSeconds };
}
