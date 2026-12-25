import {
  DeleteObjectCommand,
  DeleteObjectsCommand,
  GetObjectCommand,
  HeadObjectCommand,
  ListObjectsV2Command,
  PutObjectCommand,
  S3Client,
  type S3ClientConfig,
} from "@aws-sdk/client-s3";
import { getSignedUrl } from "@aws-sdk/s3-request-presigner";
import {
  assertValidObjectKey,
  assertValidPrefix,
  type ObjectData,
  type ObjectStorage,
  type PutObjectInput,
  type SignedUrl,
  type SignedUrlOptions,
  type StoredObject,
} from "@whatsapp-sticker/shared";

const MIN_SIGNED_URL_TTL_SECONDS = 10;
const MAX_SIGNED_URL_TTL_SECONDS = 24 * 60 * 60;
const DELETE_BATCH_LIMIT = 1000;

export function clampSignedUrlTtl(seconds: number | undefined): number {
  const value = Math.floor(seconds ?? 300);
  if (!Number.isFinite(value)) return 300;
  return Math.min(Math.max(value, MIN_SIGNED_URL_TTL_SECONDS), MAX_SIGNED_URL_TTL_SECONDS);
}

/** Build a conservative `Content-Disposition` attachment header value. */
export function contentDispositionAttachment(filename: string): string {
  const cleaned = filename
    .replace(/[\u0000-\u001f\u007f"\\]/g, "_")
    .replace(/[^\x20-\x7e]/g, "_")
    .trim()
    .slice(0, 150);
  return `attachment; filename="${cleaned || "download"}"`;
}

function sanitizeMetadata(metadata: Record<string, string> | undefined): Record<string, string> | undefined {
  if (!metadata) return undefined;
  const out: Record<string, string> = {};
  for (const [key, value] of Object.entries(metadata)) {
    const cleanKey = key.toLowerCase().replace(/[^a-z0-9_-]/g, "");
    if (!cleanKey) continue;
    out[cleanKey] = value.replace(/[^\x20-\x7e]/g, "_").slice(0, 512);
  }
  return Object.keys(out).length > 0 ? out : undefined;
}

function isNotFoundError(error: unknown): boolean {
  if (typeof error !== "object" || error === null) return false;
  const candidate = error as { name?: unknown; Code?: unknown; $metadata?: { httpStatusCode?: unknown } };
  if (candidate.$metadata?.httpStatusCode === 404) return true;
  return candidate.name === "NoSuchKey" || candidate.name === "NotFound" || candidate.Code === "NoSuchKey";
}

export type PresignGetObject = (
  command: GetObjectCommand,
  options: { expiresIn: number },
) => Promise<string>;

export interface R2ObjectStorageOptions {
  bucket: string;
  /** `https://<accountId>.r2.cloudflarestorage.com` or an S3-compatible endpoint. */
  endpoint: string;
  accessKeyId: string;
  secretAccessKey: string;
  /** R2 uses "auto". Override only for S3-compatible test servers. */
  region?: string;
  /** Use path-style URLs (needed by MinIO and similar endpoints). */
  forcePathStyle?: boolean;
  now?: () => Date;
  /** Test seam: replace the S3 client (e.g. with a fake transport). */
  client?: S3Client;
  /** Test seam: replace the presigner. */
  presign?: PresignGetObject;
}

/**
 * Private Cloudflare R2 bucket implementation of `ObjectStorage`.
 *
 * The bucket stays private: reads happen through short-lived presigned GET
 * URLs or server-side `getObject` calls. Keys are validated with the same rules
 * as the local stand-in so traversal cannot reach the bucket layer.
 */
export class R2ObjectStorage implements ObjectStorage {
  private readonly bucket: string;
  private readonly client: S3Client;
  private readonly presign: PresignGetObject;
  private readonly now: () => Date;

  constructor(options: R2ObjectStorageOptions) {
    if (!options.bucket) throw new Error("R2ObjectStorage requires a bucket");
    if (!options.endpoint) throw new Error("R2ObjectStorage requires an endpoint");
    if (!options.accessKeyId || !options.secretAccessKey) {
      throw new Error("R2ObjectStorage requires access key credentials");
    }
    this.bucket = options.bucket;
    this.now = options.now ?? (() => new Date());
    const config: S3ClientConfig = {
      region: options.region ?? "auto",
      endpoint: options.endpoint,
      forcePathStyle: options.forcePathStyle ?? false,
      credentials: {
        accessKeyId: options.accessKeyId,
        secretAccessKey: options.secretAccessKey,
      },
    };
    this.client = options.client ?? new S3Client(config);
    this.presign =
      options.presign ?? ((command, presignOptions) => getSignedUrl(this.client, command, presignOptions));
  }

  async putObject(input: PutObjectInput): Promise<StoredObject> {
    assertValidObjectKey(input.key);
    if (!(input.body instanceof Uint8Array)) throw new TypeError("body must be a Uint8Array");
    await this.client.send(
      new PutObjectCommand({
        Bucket: this.bucket,
        Key: input.key,
        Body: input.body,
        ContentType: input.contentType,
        CacheControl: input.cacheControl,
        Metadata: sanitizeMetadata(input.metadata),
      }),
    );
    return {
      key: input.key,
      size: input.body.byteLength,
      contentType: input.contentType,
      metadata: input.metadata,
    };
  }

  async getObject(key: string): Promise<ObjectData | null> {
    assertValidObjectKey(key);
    try {
      const response = await this.client.send(new GetObjectCommand({ Bucket: this.bucket, Key: key }));
      const body = response.Body ? await response.Body.transformToByteArray() : new Uint8Array(0);
      return {
        key,
        body,
        size: body.byteLength,
        contentType: response.ContentType ?? "application/octet-stream",
        metadata: response.Metadata,
      };
    } catch (error) {
      if (isNotFoundError(error)) return null;
      throw error;
    }
  }

  async headObject(key: string): Promise<StoredObject | null> {
    assertValidObjectKey(key);
    try {
      const response = await this.client.send(new HeadObjectCommand({ Bucket: this.bucket, Key: key }));
      return {
        key,
        size: response.ContentLength ?? 0,
        contentType: response.ContentType ?? "application/octet-stream",
        metadata: response.Metadata,
      };
    } catch (error) {
      if (isNotFoundError(error)) return null;
      throw error;
    }
  }

  async deleteObject(key: string): Promise<void> {
    assertValidObjectKey(key);
    await this.client.send(new DeleteObjectCommand({ Bucket: this.bucket, Key: key }));
  }

  async deleteObjects(keys: readonly string[]): Promise<void> {
    for (const key of keys) assertValidObjectKey(key);
    for (let start = 0; start < keys.length; start += DELETE_BATCH_LIMIT) {
      const batch = keys.slice(start, start + DELETE_BATCH_LIMIT);
      if (batch.length === 0) continue;
      const response = await this.client.send(
        new DeleteObjectsCommand({
          Bucket: this.bucket,
          Delete: { Objects: batch.map((key) => ({ Key: key })), Quiet: true },
        }),
      );
      const errors = response.Errors ?? [];
      if (errors.length > 0) {
        const summary = errors
          .slice(0, 5)
          .map((entry) => `${entry.Key ?? "?"}:${entry.Code ?? "?"}`)
          .join(", ");
        throw new Error(`Failed to delete ${errors.length} object(s) from storage: ${summary}`);
      }
    }
  }

  async listKeys(prefix: string): Promise<string[]> {
    assertValidPrefix(prefix);
    const keys: string[] = [];
    let continuationToken: string | undefined;
    do {
      const response = await this.client.send(
        new ListObjectsV2Command({
          Bucket: this.bucket,
          Prefix: prefix,
          ContinuationToken: continuationToken,
        }),
      );
      for (const item of response.Contents ?? []) {
        if (typeof item.Key === "string" && item.Key.length > 0) keys.push(item.Key);
      }
      continuationToken = response.IsTruncated ? response.NextContinuationToken : undefined;
    } while (continuationToken);
    return keys.sort();
  }

  async getSignedDownloadUrl(key: string, options: SignedUrlOptions = {}): Promise<SignedUrl> {
    assertValidObjectKey(key);
    const ttl = clampSignedUrlTtl(options.expiresInSeconds);
    const command = new GetObjectCommand({
      Bucket: this.bucket,
      Key: key,
      ResponseContentDisposition: options.downloadFilename
        ? contentDispositionAttachment(options.downloadFilename)
        : undefined,
    });
    const url = await this.presign(command, { expiresIn: ttl });
    return { url, expiresAt: new Date(this.now().getTime() + ttl * 1000).toISOString() };
  }
}
