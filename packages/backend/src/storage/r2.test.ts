import type { GetObjectCommand, S3Client } from "@aws-sdk/client-s3";
import { InvalidObjectKeyError } from "@whatsapp-sticker/shared";
import { describe, expect, it } from "vitest";
import {
  R2ObjectStorage,
  clampSignedUrlTtl,
  contentDispositionAttachment,
  type PresignGetObject,
} from "./r2";

type CommandLike = { constructor: { name: string }; input: Record<string, unknown> };
type Handler = (input: Record<string, unknown>) => unknown | Promise<unknown>;

/** Minimal S3 transport double that records commands and returns canned responses. */
class FakeS3Client {
  readonly calls: Array<{ name: string; input: Record<string, unknown> }> = [];
  private readonly handlers = new Map<string, Handler>();

  on(name: string, handler: Handler): this {
    this.handlers.set(name, handler);
    return this;
  }

  async send(command: CommandLike): Promise<unknown> {
    const name = command.constructor.name;
    this.calls.push({ name, input: command.input });
    const handler = this.handlers.get(name);
    if (!handler) throw new Error(`No fake handler for ${name}`);
    return handler(command.input);
  }
}

const FIXED_NOW = new Date("2026-01-02T03:04:05.000Z");

interface PresignCall {
  command: GetObjectCommand;
  options: { expiresIn: number };
}

function createStorage(fake: FakeS3Client, presign?: PresignGetObject) {
  const presignCalls: PresignCall[] = [];
  const storage = new R2ObjectStorage({
    bucket: "wa-stickers",
    endpoint: "https://account.r2.cloudflarestorage.com",
    accessKeyId: "key",
    secretAccessKey: "secret",
    now: () => FIXED_NOW,
    client: fake as unknown as S3Client,
    presign:
      presign ??
      (async (command, options) => {
        presignCalls.push({ command, options });
        return `https://signed.example/${encodeURIComponent(String(command.input.Key))}?ttl=${options.expiresIn}`;
      }),
  });
  return { storage, presignCalls };
}

function s3Error(name: string, statusCode?: number): Error {
  const error = new Error(name) as Error & { name: string; $metadata?: { httpStatusCode?: number } };
  error.name = name;
  if (statusCode !== undefined) error.$metadata = { httpStatusCode: statusCode };
  return error;
}

describe("R2ObjectStorage configuration", () => {
  it("rejects missing bucket, endpoint or credentials", () => {
    const base = {
      bucket: "b",
      endpoint: "https://account.r2.cloudflarestorage.com",
      accessKeyId: "k",
      secretAccessKey: "s",
    };
    expect(() => new R2ObjectStorage({ ...base, bucket: "" })).toThrow(/bucket/);
    expect(() => new R2ObjectStorage({ ...base, endpoint: "" })).toThrow(/endpoint/);
    expect(() => new R2ObjectStorage({ ...base, accessKeyId: "" })).toThrow(/credentials/);
    expect(() => new R2ObjectStorage({ ...base, secretAccessKey: "" })).toThrow(/credentials/);
  });
});

describe("R2ObjectStorage object operations", () => {
  it("putObject sends a private object with content type, cache control and sanitized metadata", async () => {
    const fake = new FakeS3Client().on("PutObjectCommand", () => ({}));
    const { storage } = createStorage(fake);
    const body = Uint8Array.from([1, 2, 3, 4]);

    const stored = await storage.putObject({
      key: "stickers/abc/sticker.webp",
      body,
      contentType: "image/webp",
      cacheControl: "private, max-age=31536000, immutable",
      metadata: { FrameCount: "30", badField: "line\nbreak" },
    });

    expect(stored).toEqual({
      key: "stickers/abc/sticker.webp",
      size: 4,
      contentType: "image/webp",
      metadata: { FrameCount: "30", badField: "line\nbreak" },
    });
    expect(fake.calls).toHaveLength(1);
    expect(fake.calls[0]).toMatchObject({
      name: "PutObjectCommand",
      input: {
        Bucket: "wa-stickers",
        Key: "stickers/abc/sticker.webp",
        ContentType: "image/webp",
        CacheControl: "private, max-age=31536000, immutable",
        Body: body,
        Metadata: { framecount: "30", badfield: "line_break" },
      },
    });
  });

  it("putObject validates keys and body types before touching the network", async () => {
    const fake = new FakeS3Client();
    const { storage } = createStorage(fake);
    await expect(
      storage.putObject({ key: "../escape.webp", body: new Uint8Array(1), contentType: "image/webp" }),
    ).rejects.toBeInstanceOf(InvalidObjectKeyError);
    await expect(
      storage.putObject({
        key: "stickers/abc/sticker.webp",
        body: "not-bytes" as unknown as Uint8Array,
        contentType: "image/webp",
      }),
    ).rejects.toThrow(/Uint8Array/);
    expect(fake.calls).toHaveLength(0);
  });

  it("getObject streams the body into bytes and maps missing objects to null", async () => {
    const payload = new TextEncoder().encode("animated-webp");
    const fake = new FakeS3Client()
      .on("GetObjectCommand", () => ({
        Body: { transformToByteArray: async () => payload },
        ContentType: "image/webp",
        Metadata: { frameCount: "12" },
      }))
      .on("GET_MISSING", () => {
        throw s3Error("NoSuchKey");
      });
    const ok = createStorage(fake).storage;

    const object = await ok.getObject("stickers/abc/sticker.webp");
    expect(object).toMatchObject({
      key: "stickers/abc/sticker.webp",
      size: payload.byteLength,
      contentType: "image/webp",
      metadata: { frameCount: "12" },
    });
    expect(Array.from(object?.body ?? [])).toEqual(Array.from(payload));
    expect(fake.calls[0]).toMatchObject({
      name: "GetObjectCommand",
      input: { Bucket: "wa-stickers", Key: "stickers/abc/sticker.webp" },
    });

    const missingFake = new FakeS3Client().on("GetObjectCommand", () => {
      throw s3Error("NoSuchKey");
    });
    await expect(createStorage(missingFake).storage.getObject("stickers/none/sticker.webp")).resolves.toBeNull();

    const notFoundStatusFake = new FakeS3Client().on("GetObjectCommand", () => {
      throw s3Error("NotFound", 404);
    });
    await expect(createStorage(notFoundStatusFake).storage.getObject("stickers/none/sticker.webp")).resolves.toBeNull();
  });

  it("getObject rethrows non-404 storage errors", async () => {
    const fake = new FakeS3Client().on("GetObjectCommand", () => {
      throw s3Error("AccessDenied", 403);
    });
    await expect(createStorage(fake).storage.getObject("stickers/abc/sticker.webp")).rejects.toThrow(/AccessDenied/);
  });

  it("headObject returns metadata or null for missing objects", async () => {
    const fake = new FakeS3Client().on("HeadObjectCommand", (input) => {
      if (String(input.Key).endsWith("missing.webp")) throw s3Error("NotFound", 404);
      return { ContentLength: 1234, ContentType: "image/webp", Metadata: { stickerid: "abc" } };
    });
    const { storage } = createStorage(fake);

    await expect(storage.headObject("stickers/abc/sticker.webp")).resolves.toEqual({
      key: "stickers/abc/sticker.webp",
      size: 1234,
      contentType: "image/webp",
      metadata: { stickerid: "abc" },
    });
    await expect(storage.headObject("stickers/missing.webp")).resolves.toBeNull();
    expect(fake.calls[0]).toMatchObject({
      name: "HeadObjectCommand",
      input: { Bucket: "wa-stickers", Key: "stickers/abc/sticker.webp" },
    });
  });

  it("deleteObject sends DeleteObjectCommand for valid keys", async () => {
    const fake = new FakeS3Client().on("DeleteObjectCommand", () => ({}));
    const { storage } = createStorage(fake);
    await storage.deleteObject("conversions/abc/source/source.mp4");
    expect(fake.calls[0]).toMatchObject({
      name: "DeleteObjectCommand",
      input: { Bucket: "wa-stickers", Key: "conversions/abc/source/source.mp4" },
    });
    await expect(storage.deleteObject("a//b")).rejects.toBeInstanceOf(InvalidObjectKeyError);
  });

  it("deleteObjects batches at 1000 keys, validates every key and surfaces per-key errors", async () => {
    const fake = new FakeS3Client().on("DeleteObjectsCommand", () => ({}));
    const { storage } = createStorage(fake);
    const keys = Array.from({ length: 1001 }, (_, index) => `conversions/id/source/f${index}.gif`);

    await storage.deleteObjects(keys);

    expect(fake.calls).toHaveLength(2);
    expect(fake.calls.map((call) => call.name)).toEqual(["DeleteObjectsCommand", "DeleteObjectsCommand"]);
    expect(fake.calls[0]?.input.Delete).toMatchObject({ Quiet: true });
    expect((fake.calls[0]?.input.Delete as { Objects: unknown[] }).Objects).toHaveLength(1000);
    expect((fake.calls[1]?.input.Delete as { Objects: unknown[] }).Objects).toEqual([{ Key: keys[1000] }]);

    const invalidFake = new FakeS3Client().on("DeleteObjectsCommand", () => ({}));
    await expect(createStorage(invalidFake).storage.deleteObjects(["ok/key", "../bad"])).rejects.toBeInstanceOf(
      InvalidObjectKeyError,
    );
    expect(invalidFake.calls).toHaveLength(0);

    const failingFake = new FakeS3Client().on("DeleteObjectsCommand", () => ({
      Errors: [{ Key: "conversions/id/source/a.gif", Code: "AccessDenied" }],
    }));
    await expect(createStorage(failingFake).storage.deleteObjects(["conversions/id/source/a.gif"])).rejects.toThrow(
      /AccessDenied/,
    );
  });

  it("listKeys follows continuation tokens and sorts keys", async () => {
    const pages: Record<string, unknown> = {
      "": { Contents: [{ Key: "stickers/b/sticker.webp" }, { Key: "stickers/a/sticker.webp" }], IsTruncated: true, NextContinuationToken: "page-2" },
      "page-2": { Contents: [{ Key: "stickers/c/sticker.webp" }], IsTruncated: false },
    };
    const fake = new FakeS3Client().on("ListObjectsV2Command", (input) => pages[String(input.ContinuationToken ?? "")]);
    const { storage } = createStorage(fake);

    await expect(storage.listKeys("stickers/")).resolves.toEqual([
      "stickers/a/sticker.webp",
      "stickers/b/sticker.webp",
      "stickers/c/sticker.webp",
    ]);
    expect(fake.calls).toHaveLength(2);
    expect(fake.calls[0]?.input).toMatchObject({ Bucket: "wa-stickers", Prefix: "stickers/" });
    expect(fake.calls[1]?.input).toMatchObject({ ContinuationToken: "page-2" });
    await expect(storage.listKeys("../")).rejects.toBeInstanceOf(InvalidObjectKeyError);
  });

  it("getSignedDownloadUrl presigns a short-lived GET with optional attachment disposition", async () => {
    const fake = new FakeS3Client();
    const { storage, presignCalls } = createStorage(fake);

    const signed = await storage.getSignedDownloadUrl("stickers/abc/sticker.webp", {
      expiresInSeconds: 120,
      downloadFilename: 'my "sticker".webp',
    });

    expect(signed).toEqual({
      url: "https://signed.example/stickers%2Fabc%2Fsticker.webp?ttl=120",
      expiresAt: new Date(FIXED_NOW.getTime() + 120_000).toISOString(),
    });
    expect(presignCalls).toHaveLength(1);
    expect(presignCalls[0]?.options).toEqual({ expiresIn: 120 });
    expect(presignCalls[0]?.command.input).toMatchObject({
      Bucket: "wa-stickers",
      Key: "stickers/abc/sticker.webp",
      ResponseContentDisposition: 'attachment; filename="my _sticker_.webp"',
    });
    expect(fake.calls).toHaveLength(0);
  });

  it("clamps signed URL TTLs and omits Content-Disposition without a filename", async () => {
    const { storage, presignCalls } = createStorage(new FakeS3Client());

    const tooShort = await storage.getSignedDownloadUrl("stickers/abc/sticker.webp", { expiresInSeconds: 1 });
    expect(presignCalls[0]?.options.expiresIn).toBe(10);
    expect(tooShort.expiresAt).toBe(new Date(FIXED_NOW.getTime() + 10_000).toISOString());
    expect(presignCalls[0]?.command.input.ResponseContentDisposition).toBeUndefined();

    await storage.getSignedDownloadUrl("stickers/abc/sticker.webp", { expiresInSeconds: 999_999 });
    expect(presignCalls[1]?.options.expiresIn).toBe(86_400);

    await storage.getSignedDownloadUrl("stickers/abc/sticker.webp");
    expect(presignCalls[2]?.options.expiresIn).toBe(300);
    await expect(storage.getSignedDownloadUrl("bad//key")).rejects.toBeInstanceOf(InvalidObjectKeyError);
  });
});

describe("R2 helpers", () => {
  it("clamps TTL values", () => {
    expect(clampSignedUrlTtl(undefined)).toBe(300);
    expect(clampSignedUrlTtl(Number.NaN)).toBe(300);
    expect(clampSignedUrlTtl(0)).toBe(10);
    expect(clampSignedUrlTtl(600)).toBe(600);
    expect(clampSignedUrlTtl(1_000_000)).toBe(86_400);
  });

  it("builds safe attachment headers", () => {
    expect(contentDispositionAttachment("whatsapp-sticker-abc.webp")).toBe(
      'attachment; filename="whatsapp-sticker-abc.webp"',
    );
    expect(contentDispositionAttachment('a"b\\c\r\nd.webp')).toBe('attachment; filename="a_b_c__d.webp"');
    expect(contentDispositionAttachment("")).toBe('attachment; filename="download"');
    expect(contentDispositionAttachment("sticker-\u00e9.webp")).toBe('attachment; filename="sticker-_.webp"');
    expect(contentDispositionAttachment("x".repeat(300)).length).toBeLessThanOrEqual(180);
  });
});
