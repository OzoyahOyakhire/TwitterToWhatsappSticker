import { createHmac, timingSafeEqual } from "node:crypto";
import { mkdir, readFile, readdir, rename, rm, stat, writeFile } from "node:fs/promises";
import path from "node:path";
import { randomUUID } from "node:crypto";
import { assertValidObjectKey, assertValidPrefix } from "./keys";
import type {
  ObjectData,
  ObjectStorage,
  PutObjectInput,
  SignedUrl,
  SignedUrlOptions,
  StoredObject,
} from "./types";

const DEFAULT_SIGNING_SECRET = "local-dev-only-storage-signing-secret";
const DEFAULT_PUBLIC_PATH = "/api/local-storage";
const META_DIRECTORY = ".meta";

interface LocalObjectMetadata {
  contentType: string;
  metadata?: Record<string, string>;
  size: number;
}

export interface LocalObjectStorageOptions {
  /** Directory that backs the bucket. Must be dedicated to this storage. */
  rootDir: string;
  /** Secret used to sign download URLs. Override outside local development. */
  signingSecret?: string;
  /** URL prefix served by the web app's local storage route handler. */
  publicPath?: string;
  /** Injectable clock for tests. */
  now?: () => Date;
}

function encodeSignature(secret: string, key: string, expires: number, filename: string): string {
  return createHmac("sha256", secret)
    .update(`${key}\n${expires}\n${filename}`)
    .digest("hex");
}

export interface VerifyLocalSignedUrlInput {
  key: string;
  expires: number;
  signature: string;
  filename?: string;
  secret?: string;
  now?: Date;
}

/**
 * Verify a signed local-storage URL. Returns a result object instead of
 * throwing so route handlers map failures to 403/404 deliberately.
 */
export function verifyLocalSignedUrl(input: VerifyLocalSignedUrlInput): {
  valid: boolean;
  reason?: "malformed" | "expired" | "bad_signature";
} {
  let key: string;
  try {
    assertValidObjectKey(input.key);
    key = input.key;
  } catch {
    return { valid: false, reason: "malformed" };
  }
  if (!Number.isFinite(input.expires) || typeof input.signature !== "string") {
    return { valid: false, reason: "malformed" };
  }
  if (!/^[0-9a-f]{64}$/i.test(input.signature)) {
    return { valid: false, reason: "malformed" };
  }
  const nowSeconds = Math.floor((input.now ?? new Date()).getTime() / 1000);
  if (input.expires <= nowSeconds) {
    return { valid: false, reason: "expired" };
  }

  const secret = input.secret ?? process.env.STORAGE_SIGNING_SECRET ?? DEFAULT_SIGNING_SECRET;
  const filename = input.filename ?? "";
  const expected = encodeSignature(secret, key, input.expires, filename);
  const provided = input.signature.toLowerCase();
  const matches = timingSafeEqual(Buffer.from(expected, "utf8"), Buffer.from(provided, "utf8"));
  return matches ? { valid: true } : { valid: false, reason: "bad_signature" };
}

/**
 * Filesystem-backed ObjectStorage stand-in for tests and local development.
 *
 * It deliberately implements the same signed-URL and key-validation rules as
 * the R2 adapter so the API layer can be exercised without cloud credentials.
 * It is NOT intended for production use.
 */
export class LocalObjectStorage implements ObjectStorage {
  private readonly rootDir: string;
  private readonly metaDir: string;
  private readonly signingSecret: string;
  private readonly publicPath: string;
  private readonly now: () => Date;

  constructor(options: LocalObjectStorageOptions) {
    if (!options.rootDir) throw new Error("LocalObjectStorage requires a rootDir");
    this.rootDir = path.resolve(options.rootDir);
    this.metaDir = path.join(this.rootDir, META_DIRECTORY);
    this.signingSecret = options.signingSecret ?? process.env.STORAGE_SIGNING_SECRET ?? DEFAULT_SIGNING_SECRET;
    this.publicPath = (options.publicPath ?? DEFAULT_PUBLIC_PATH).replace(/\/+$/, "");
    this.now = options.now ?? (() => new Date());
  }

  private resolveObjectPath(key: string): string {
    assertValidObjectKey(key);
    const resolved = path.resolve(this.rootDir, ...key.split("/"));
    if (resolved !== this.rootDir && !resolved.startsWith(this.rootDir + path.sep)) {
      throw new Error("Object path escapes storage root");
    }
    return resolved;
  }

  private resolveMetaPath(key: string): string {
    assertValidObjectKey(key);
    const resolved = path.resolve(this.metaDir, ...key.split("/")) + ".json";
    if (!resolved.startsWith(this.metaDir + path.sep)) {
      throw new Error("Metadata path escapes storage root");
    }
    return resolved;
  }

  async putObject(input: PutObjectInput): Promise<StoredObject> {
    const objectPath = this.resolveObjectPath(input.key);
    if (!(input.body instanceof Uint8Array)) throw new TypeError("body must be a Uint8Array");
    await mkdir(path.dirname(objectPath), { recursive: true });
    await mkdir(path.dirname(this.resolveMetaPath(input.key)), { recursive: true });

    // Atomic replace so readers never observe a half-written asset.
    const tempPath = `${objectPath}.${randomUUID()}.tmp`;
    await writeFile(tempPath, input.body);
    await rename(tempPath, objectPath);

    const meta: LocalObjectMetadata = {
      contentType: input.contentType,
      metadata: input.metadata,
      size: input.body.byteLength,
    };
    await writeFile(this.resolveMetaPath(input.key), JSON.stringify(meta), "utf8");

    return { key: input.key, size: meta.size, contentType: meta.contentType, metadata: meta.metadata };
  }

  private async readMeta(key: string): Promise<LocalObjectMetadata | null> {
    try {
      const raw = await readFile(this.resolveMetaPath(key), "utf8");
      const parsed = JSON.parse(raw) as Partial<LocalObjectMetadata>;
      if (typeof parsed.contentType !== "string" || typeof parsed.size !== "number") return null;
      return { contentType: parsed.contentType, size: parsed.size, metadata: parsed.metadata };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async getObject(key: string): Promise<ObjectData | null> {
    const objectPath = this.resolveObjectPath(key);
    try {
      const [body, meta] = await Promise.all([readFile(objectPath), this.readMeta(key)]);
      return {
        key,
        body: new Uint8Array(body.buffer, body.byteOffset, body.byteLength),
        size: body.byteLength,
        contentType: meta?.contentType ?? "application/octet-stream",
        metadata: meta?.metadata,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async headObject(key: string): Promise<StoredObject | null> {
    const objectPath = this.resolveObjectPath(key);
    try {
      const [info, meta] = await Promise.all([stat(objectPath), this.readMeta(key)]);
      if (!info.isFile()) return null;
      return {
        key,
        size: info.size,
        contentType: meta?.contentType ?? "application/octet-stream",
        metadata: meta?.metadata,
      };
    } catch (error) {
      if ((error as NodeJS.ErrnoException).code === "ENOENT") return null;
      throw error;
    }
  }

  async deleteObject(key: string): Promise<void> {
    const objectPath = this.resolveObjectPath(key);
    await Promise.all([
      rm(objectPath, { force: true }),
      rm(this.resolveMetaPath(key), { force: true }),
    ]);
  }

  async deleteObjects(keys: readonly string[]): Promise<void> {
    for (const key of keys) {
      await this.deleteObject(key);
    }
  }

  async listKeys(prefix: string): Promise<string[]> {
    assertValidPrefix(prefix);
    const results: string[] = [];

    const walk = async (directory: string, relative: string): Promise<void> => {
      let entries;
      try {
        entries = await readdir(directory, { withFileTypes: true });
      } catch (error) {
        if ((error as NodeJS.ErrnoException).code === "ENOENT") return;
        throw error;
      }
      for (const entry of entries) {
        // Skip metadata sidecars; the leading dot cannot collide with keys.
        if (relative === "" && entry.name === META_DIRECTORY) continue;
        const childRelative = relative ? `${relative}/${entry.name}` : entry.name;
        if (entry.isDirectory()) {
          await walk(path.join(directory, entry.name), childRelative);
        } else if (entry.isFile() && !entry.name.endsWith(".tmp")) {
          if (prefix === "" || childRelative.startsWith(prefix)) results.push(childRelative);
        }
      }
    };

    await walk(this.rootDir, "");
    return results.sort();
  }

  async getSignedDownloadUrl(key: string, options: SignedUrlOptions = {}): Promise<SignedUrl> {
    assertValidObjectKey(key);
    const ttl = Math.min(Math.max(Math.floor(options.expiresInSeconds ?? 300), 10), 24 * 60 * 60);
    const expires = Math.floor(this.now().getTime() / 1000) + ttl;
    const filename = options.downloadFilename ?? "";
    const signature = encodeSignature(this.signingSecret, key, expires, filename);
    const encodedPath = key.split("/").map(encodeURIComponent).join("/");
    const params = new URLSearchParams({ expires: String(expires), signature });
    if (filename) params.set("filename", filename);
    return {
      url: `${this.publicPath}/${encodedPath}?${params.toString()}`,
      expiresAt: new Date(expires * 1000).toISOString(),
    };
  }
}
