import { describe, expect, it } from "vitest";
import { DELETE_TOKEN_HEADER, createDeleteToken, verifyDeleteToken } from "./delete-token";

const STICKER_ID = "0b1b632c-09b2-4e02-9d5c-cdb1d415540a";
const OTHER_ID = "43f825b2-8a3a-4203-be9e-7ad4e94d382a";
const SECRET = "test-delete-token-secret-0123456789abcdef";

describe("sticker delete tokens", () => {
  it("creates a deterministic 64-character hex token bound to the sticker id and secret", () => {
    const token = createDeleteToken(STICKER_ID, SECRET);
    expect(token).toMatch(/^[0-9a-f]{64}$/);
    expect(createDeleteToken(STICKER_ID, SECRET)).toBe(token);
    expect(createDeleteToken(OTHER_ID, SECRET)).not.toBe(token);
    expect(createDeleteToken(STICKER_ID, `${SECRET}-rotated`)).not.toBe(token);
  });

  it("verifies the matching token, case-insensitively and after trimming", () => {
    const token = createDeleteToken(STICKER_ID, SECRET);
    expect(verifyDeleteToken(STICKER_ID, token, SECRET)).toBe(true);
    expect(verifyDeleteToken(STICKER_ID, token.toUpperCase(), SECRET)).toBe(true);
    expect(verifyDeleteToken(STICKER_ID, `  ${token}\n`, SECRET)).toBe(true);
  });

  it("rejects tokens for another sticker, wrong secrets, tampering and malformed input", () => {
    const token = createDeleteToken(STICKER_ID, SECRET);
    expect(verifyDeleteToken(OTHER_ID, token, SECRET)).toBe(false);
    expect(verifyDeleteToken(STICKER_ID, token, "another-secret")).toBe(false);
    expect(verifyDeleteToken(STICKER_ID, `${token.slice(0, -1)}${token.endsWith("0") ? "1" : "0"}`, SECRET)).toBe(false);
    expect(verifyDeleteToken(STICKER_ID, "", SECRET)).toBe(false);
    expect(verifyDeleteToken(STICKER_ID, undefined, SECRET)).toBe(false);
    expect(verifyDeleteToken(STICKER_ID, null, SECRET)).toBe(false);
    expect(verifyDeleteToken(STICKER_ID, "short", SECRET)).toBe(false);
    expect(verifyDeleteToken(STICKER_ID, "z".repeat(64), SECRET)).toBe(false);
    expect(verifyDeleteToken(STICKER_ID, token, "")).toBe(false);
  });

  it("refuses to create tokens without a secret", () => {
    expect(() => createDeleteToken(STICKER_ID, "")).toThrow(/secret is required/i);
  });

  it("exposes the documented header name", () => {
    expect(DELETE_TOKEN_HEADER).toBe("x-sticker-delete-token");
  });
});
