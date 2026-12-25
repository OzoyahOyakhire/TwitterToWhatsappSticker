/** Key naming rules for object storage (R2 in production, local stand-in in tests). */

const SEGMENT_PATTERN = /^[A-Za-z0-9][A-Za-z0-9._-]*$/;

export class InvalidObjectKeyError extends Error {
  constructor(key: string) {
    super(`Invalid object key: ${JSON.stringify(key)}`);
    this.name = "InvalidObjectKeyError";
  }
}

/**
 * Object keys are always server-generated or server-validated. This rejects
 * traversal, absolute paths, backslashes, control characters, empty segments
 * and anything outside a conservative ASCII alphabet.
 */
export function assertValidObjectKey(key: string): void {
  if (typeof key !== "string" || key.length === 0 || key.length > 512) {
    throw new InvalidObjectKeyError(key);
  }
  if (key.startsWith("/") || key.endsWith("/") || key.includes("\\") || key.includes("//")) {
    throw new InvalidObjectKeyError(key);
  }
  const segments = key.split("/");
  if (segments.some((segment) => !SEGMENT_PATTERN.test(segment) || segment === "." || segment === "..")) {
    throw new InvalidObjectKeyError(key);
  }
}

export function assertValidPrefix(prefix: string): void {
  if (prefix === "") return;
  if (typeof prefix !== "string" || prefix.length > 512 || prefix.startsWith("/") || prefix.includes("\\")) {
    throw new InvalidObjectKeyError(prefix);
  }
  const body = prefix.endsWith("/") ? prefix.slice(0, -1) : prefix;
  if (body.length === 0) throw new InvalidObjectKeyError(prefix);
  const segments = body.split("/");
  if (segments.some((segment) => !SEGMENT_PATTERN.test(segment) || segment === "." || segment === "..")) {
    throw new InvalidObjectKeyError(prefix);
  }
}

const ID_PATTERN = /^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i;

function assertEntityId(id: string): void {
  if (!ID_PATTERN.test(id)) throw new InvalidObjectKeyError(id);
}

export function conversionPrefix(conversionId: string): string {
  assertEntityId(conversionId);
  return `conversions/${conversionId}/`;
}

/** Raw user upload or extracted source media. Temporary. */
export function sourceObjectKey(conversionId: string, extension: string): string {
  const key = `${conversionPrefix(conversionId)}source/source.${extension}`;
  assertValidObjectKey(key);
  return key;
}

/** Worker scratch files uploaded for debugging during development. Temporary. */
export function intermediateObjectKey(conversionId: string, name: string): string {
  const key = `${conversionPrefix(conversionId)}intermediate/${name}`;
  assertValidObjectKey(key);
  return key;
}

export function stickerPrefix(stickerId: string): string {
  assertEntityId(stickerId);
  return `stickers/${stickerId}/`;
}

/** Finished sticker. Persistent until the owner deletes it. */
export function stickerObjectKey(stickerId: string): string {
  const key = `${stickerPrefix(stickerId)}sticker.webp`;
  assertValidObjectKey(key);
  return key;
}
