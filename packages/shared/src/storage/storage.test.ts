import { mkdtemp, rm } from "node:fs/promises";
import os from "node:os";
import path from "node:path";
import { afterEach, beforeEach, describe, expect, it } from "vitest";
import {
  InvalidObjectKeyError,
  LocalObjectStorage,
  assertValidObjectKey,
  assertValidPrefix,
  conversionPrefix,
  intermediateObjectKey,
  sourceObjectKey,
  stickerObjectKey,
  stickerPrefix,
  verifyLocalSignedUrl,
} from "./index";

const CONVERSION_ID = "3f0c1a2b-4d5e-4f60-8a7b-9c0d1e2f3a4b";
const STICKER_ID = "9a8b7c6d-5e4f-4a3b-8c2d-1e0f2a3b4c5d";

function encodeKeyForUrl(key: string): string {
  return key.split("/").map(encodeURIComponent).join("/");
}

describe("object keys", () => {
  it("builds deterministic, scoped keys", () => {
    expect(conversionPrefix(CONVERSION_ID)).toBe(`conversions/${CONVERSION_ID}/`);
    expect(sourceObjectKey(CONVERSION_ID, "mp4")).toBe(
      `conversions/${CONVERSION_ID}/source/source.mp4`,
    );
    expect(intermediateObjectKey(CONVERSION_ID, "frame_001.webp")).toBe(
      `conversions/${CONVERSION_ID}/intermediate/frame_001.webp`,
    );
    expect(stickerPrefix(STICKER_ID)).toBe(`stickers/${STICKER_ID}/`);
    expect(stickerObjectKey(STICKER_ID)).toBe(`stickers/${STICKER_ID}/sticker.webp`);
  });

  it("rejects traversal, absolute paths, backslashes and control characters", () => {
    const badKeys = [
      "",
      "/etc/passwd",
      "conversions/../../secret",
      "a/../b",
      "a//b",
      "a\\b",
      "a/./b",
      "conversions/id/",
      "key with spaces",
      "key\u0000name",
      "-leading-dash",
      ".hidden",
      "a/b:c",
      `${"a".repeat(600)}`,
    ];
    for (const key of badKeys) {
      expect(() => assertValidObjectKey(key), key).toThrow(InvalidObjectKeyError);
    }
    expect(() => assertValidObjectKey("conversions/abc/source/source.mp4")).not.toThrow();
  });

  it("validates prefixes separately from object keys", () => {
    expect(() => assertValidPrefix("")).not.toThrow();
    expect(() => assertValidPrefix("conversions/abc/")).not.toThrow();
    expect(() => assertValidPrefix("conversions/abc")).not.toThrow();
    expect(() => assertValidPrefix("../")).toThrow(InvalidObjectKeyError);
    expect(() => assertValidPrefix("/conversions/")).toThrow(InvalidObjectKeyError);
    expect(() => assertValidPrefix("conversions//")).toThrow(InvalidObjectKeyError);
  });

  it("refuses non-UUID ids", () => {
    expect(() => stickerObjectKey("../../escape")).toThrow(InvalidObjectKeyError);
    expect(() => sourceObjectKey("not-a-uuid", "mp4")).toThrow(InvalidObjectKeyError);
  });
});

describe("LocalObjectStorage", () => {
  let rootDir: string;
  let storage: LocalObjectStorage;
  const fixedNow = new Date("2026-01-01T00:00:00.000Z");
  const secret = "test-signing-secret";

  beforeEach(async () => {
    rootDir = await mkdtemp(path.join(os.tmpdir(), "sticker-storage-"));
    storage = new LocalObjectStorage({ rootDir, signingSecret: secret, now: () => fixedNow });
  });

  afterEach(async () => {
    await rm(rootDir, { recursive: true, force: true });
  });

  it("puts, heads, gets and deletes objects", async () => {
    const key = sourceObjectKey(CONVERSION_ID, "gif");
    const body = Uint8Array.from([1, 2, 3, 4, 5]);

    const stored = await storage.putObject({
      key,
      body,
      contentType: "image/gif",
      metadata: { originalName: "cat.gif" },
    });
    expect(stored).toEqual({
      key,
      size: 5,
      contentType: "image/gif",
      metadata: { originalName: "cat.gif" },
    });

    const head = await storage.headObject(key);
    expect(head).toEqual(stored);

    const fetched = await storage.getObject(key);
    expect(fetched?.contentType).toBe("image/gif");
    expect(fetched?.metadata).toEqual({ originalName: "cat.gif" });
    expect(Array.from(fetched?.body ?? [])).toEqual([1, 2, 3, 4, 5]);

    await storage.deleteObject(key);
    expect(await storage.getObject(key)).toBeNull();
    expect(await storage.headObject(key)).toBeNull();
  });

  it("returns null for missing objects and deletes missing keys idempotently", async () => {
    expect(await storage.getObject("missing/object.webp")).toBeNull();
    expect(await storage.headObject("missing/object.webp")).toBeNull();
    await expect(storage.deleteObject("missing/object.webp")).resolves.toBeUndefined();
  });

  it("overwrites atomically and lists objects only under the requested prefix", async () => {
    await storage.putObject({ key: sourceObjectKey(CONVERSION_ID, "mp4"), body: Uint8Array.of(1), contentType: "video/mp4" });
    await storage.putObject({ key: stickerObjectKey(STICKER_ID), body: Uint8Array.of(2), contentType: "image/webp" });
    await storage.putObject({
      key: stickerObjectKey("11111111-2222-4333-8444-555555555555"),
      body: Uint8Array.of(3),
      contentType: "image/webp",
    });

    // Overwrite must not leave temp files or metadata-only entries behind.
    await storage.putObject({ key: stickerObjectKey(STICKER_ID), body: Uint8Array.of(9, 9), contentType: "image/webp" });

    expect(await storage.listKeys("")).toEqual([
      sourceObjectKey(CONVERSION_ID, "mp4"),
      stickerObjectKey("11111111-2222-4333-8444-555555555555"),
      stickerObjectKey(STICKER_ID),
    ]);
    expect(await storage.listKeys(conversionPrefix(CONVERSION_ID))).toEqual([
      sourceObjectKey(CONVERSION_ID, "mp4"),
    ]);
    expect(await storage.listKeys(stickerPrefix(STICKER_ID))).toEqual([stickerObjectKey(STICKER_ID)]);
    expect(await storage.listKeys("does-not-exist/")).toEqual([]);

    const overwritten = await storage.getObject(stickerObjectKey(STICKER_ID));
    expect(Array.from(overwritten?.body ?? [])).toEqual([9, 9]);
  });

  it("deletes many objects at once", async () => {
    const a = sourceObjectKey(CONVERSION_ID, "mp4");
    const b = stickerObjectKey(STICKER_ID);
    await storage.putObject({ key: a, body: Uint8Array.of(1), contentType: "video/mp4" });
    await storage.putObject({ key: b, body: Uint8Array.of(2), contentType: "image/webp" });
    await storage.deleteObjects([a, b]);
    expect(await storage.listKeys("")).toEqual([]);
  });

  it("rejects invalid keys on every operation", async () => {
    await expect(
      storage.putObject({ key: "../escape.webp", body: Uint8Array.of(1), contentType: "image/webp" }),
    ).rejects.toThrow();
    await expect(storage.getObject("../escape.webp")).rejects.toThrow();
    await expect(storage.deleteObject("a//b")).rejects.toThrow();
    await expect(storage.getSignedDownloadUrl("../escape.webp")).rejects.toThrow();
    await expect(storage.listKeys("../")).rejects.toThrow();
  });

  it("signs download URLs that verify before expiry and fail after tampering", async () => {
    const key = stickerObjectKey(STICKER_ID);
    const signed = await storage.getSignedDownloadUrl(key, { expiresInSeconds: 300 });
    const url = new URL(signed.url, "http://localhost");
    const expires = Number(url.searchParams.get("expires"));
    const signature = url.searchParams.get("signature") ?? "";

    expect(url.pathname).toBe(`/api/local-storage/${encodeKeyForUrl(key)}`);
    expect(new Date(signed.expiresAt).toISOString()).toBe("2026-01-01T00:05:00.000Z");
    expect(expires).toBe(Math.floor(fixedNow.getTime() / 1000) + 300);

    expect(verifyLocalSignedUrl({ key, expires, signature, secret, now: fixedNow }).valid).toBe(true);
    expect(
      verifyLocalSignedUrl({ key, expires, signature, secret, now: new Date(fixedNow.getTime() + 300_000) }),
    ).toEqual({ valid: false, reason: "expired" });
    expect(
      verifyLocalSignedUrl({ key, expires, signature, secret, now: new Date(fixedNow.getTime() + 299_000) }).valid,
    ).toBe(true);

    // Tampered key, expiry, filename or signature all fail.
    expect(
      verifyLocalSignedUrl({ key: sourceObjectKey(CONVERSION_ID, "mp4"), expires, signature, secret, now: fixedNow }),
    ).toEqual({ valid: false, reason: "bad_signature" });
    expect(
      verifyLocalSignedUrl({ key, expires: expires + 60, signature, secret, now: fixedNow }),
    ).toEqual({ valid: false, reason: "bad_signature" });
    expect(
      verifyLocalSignedUrl({ key, expires, signature, filename: "x.webp", secret, now: fixedNow }),
    ).toEqual({ valid: false, reason: "bad_signature" });
    expect(
      verifyLocalSignedUrl({ key, expires, signature: "f".repeat(64), secret, now: fixedNow }),
    ).toEqual({ valid: false, reason: "bad_signature" });
    expect(
      verifyLocalSignedUrl({ key, expires, signature: "not-hex", secret, now: fixedNow }),
    ).toEqual({ valid: false, reason: "malformed" });
    expect(
      verifyLocalSignedUrl({ key: "../x", expires, signature, secret, now: fixedNow }),
    ).toEqual({ valid: false, reason: "malformed" });
  });

  it("binds downloadFilename into the signature and clamps TTL", async () => {
    const key = stickerObjectKey(STICKER_ID);
    const signed = await storage.getSignedDownloadUrl(key, {
      expiresInSeconds: 5, // clamped to the 10s floor
      downloadFilename: "my-sticker.webp",
    });
    const url = new URL(signed.url, "http://localhost");
    const expires = Number(url.searchParams.get("expires"));
    const signature = url.searchParams.get("signature") ?? "";
    expect(url.searchParams.get("filename")).toBe("my-sticker.webp");
    expect(expires).toBe(Math.floor(fixedNow.getTime() / 1000) + 10);

    expect(
      verifyLocalSignedUrl({ key, expires, signature, filename: "my-sticker.webp", secret, now: fixedNow }).valid,
    ).toBe(true);
    expect(verifyLocalSignedUrl({ key, expires, signature, secret, now: fixedNow }).valid).toBe(false);
  });
});
