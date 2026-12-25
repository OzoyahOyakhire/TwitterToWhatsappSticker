import { createHmac, timingSafeEqual } from "node:crypto";

/** Header carrying the per-sticker delete token on `DELETE /api/stickers/:id`. */
export const DELETE_TOKEN_HEADER = "x-sticker-delete-token";

const TOKEN_PATTERN = /^[0-9a-f]{64}$/;

function computeDeleteToken(stickerId: string, secret: string): string {
  return createHmac("sha256", secret).update(`sticker-delete:v1:${stickerId}`).digest("hex");
}

/**
 * There is no account system, so deleting a sticker requires proof that the
 * caller created it. The token is an HMAC over the sticker id; only its holder
 * (the browser that uploaded the source) can delete, and the server never
 * needs to store it. It is returned once from `POST /api/convert` and never
 * from read endpoints.
 */
export function createDeleteToken(stickerId: string, secret: string): string {
  if (!secret) throw new Error("A secret is required to create delete tokens");
  return computeDeleteToken(stickerId, secret);
}

export function verifyDeleteToken(
  stickerId: string,
  token: string | null | undefined,
  secret: string,
): boolean {
  if (!secret || typeof token !== "string") return false;
  const normalized = token.trim().toLowerCase();
  if (!TOKEN_PATTERN.test(normalized)) return false;
  const expected = computeDeleteToken(stickerId, secret);
  return timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(normalized, "utf8"));
}
