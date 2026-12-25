/**
 * Content sniffing for uploaded/pasted-into-storage source media.
 *
 * MIME types and file extensions come from the client and are untrusted, so the
 * API and worker classify files from their leading bytes instead.
 */
import type { SourceFormat } from "./constants";

const PNG_SIGNATURE = [0x89, 0x50, 0x4e, 0x47, 0x0d, 0x0a, 0x1a, 0x0a] as const;

function startsWith(bytes: Uint8Array, signature: readonly number[], offset = 0): boolean {
  if (bytes.length < offset + signature.length) return false;
  for (let i = 0; i < signature.length; i += 1) {
    if (bytes[offset + i] !== signature[i]) return false;
  }
  return true;
}

function ascii(bytes: Uint8Array, start: number, length: number): string {
  let out = "";
  for (let i = start; i < start + length && i < bytes.length; i += 1) {
    out += String.fromCharCode(bytes[i] ?? 0);
  }
  return out;
}

/** True when a PNG byte stream contains an `acTL` chunk (APNG animation control). */
export function isAnimatedPng(bytes: Uint8Array): boolean {
  if (!startsWith(bytes, PNG_SIGNATURE)) return false;
  // Walk PNG chunks so text/IDAT payloads cannot spoof an acTL marker.
  let offset = PNG_SIGNATURE.length;
  let firstChunk = true;
  while (offset + 12 <= bytes.length) {
    const length =
      (((bytes[offset] ?? 0) << 24) |
        ((bytes[offset + 1] ?? 0) << 16) |
        ((bytes[offset + 2] ?? 0) << 8) |
        (bytes[offset + 3] ?? 0)) >>>
      0;
    const type = ascii(bytes, offset + 4, 4);
    // A chunk must fit completely (length + type + CRC) inside the buffer.
    if (length > bytes.length - offset - 12) return false;
    // The PNG specification requires IHDR as the first chunk.
    if (firstChunk && type !== "IHDR") return false;
    firstChunk = false;
    if (type === "acTL") return true;
    if (type === "IEND") return false;
    offset += 12 + length;
  }
  return false;
}

/**
 * Classify the leading bytes of a candidate source file.
 * Returns null when the bytes are not a supported animated source container.
 */
export function detectSourceFormat(bytes: Uint8Array): SourceFormat | null {
  if (startsWith(bytes, [0x47, 0x49, 0x46, 0x38])) {
    // GIF87a / GIF89a
    const version = ascii(bytes, 4, 2);
    return version === "7a" || version === "9a" ? "gif" : null;
  }

  if (startsWith(bytes, [0x1a, 0x45, 0xdf, 0xa3])) {
    // EBML header (Matroska/WebM). The worker's probe rejects non-WebM EBML.
    return "webm";
  }

  if (bytes.length >= 12 && ascii(bytes, 4, 4) === "ftyp") {
    return "mp4";
  }

  if (startsWith(bytes, PNG_SIGNATURE)) {
    return isAnimatedPng(bytes) ? "apng" : null;
  }

  return null;
}
