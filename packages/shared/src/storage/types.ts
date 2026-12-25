export interface PutObjectInput {
  key: string;
  body: Uint8Array;
  contentType: string;
  /** Optional immutable cache hint, e.g. for stickers served via signed URLs. */
  cacheControl?: string;
  metadata?: Record<string, string>;
}

export interface StoredObject {
  key: string;
  size: number;
  contentType: string;
  metadata?: Record<string, string>;
}

export interface ObjectData extends StoredObject {
  body: Uint8Array;
}

export interface SignedUrl {
  url: string;
  expiresAt: string;
}

export interface SignedUrlOptions {
  expiresInSeconds?: number;
  /** Forces `Content-Disposition` on the response (e.g. attachment download). */
  downloadFilename?: string;
}

/**
 * Storage abstraction used by the web app and the worker.
 *
 * Production implementation: private Cloudflare R2 bucket, signed GET URLs
 * only, no public bucket access. Tests and local development: the local
 * filesystem stand-in in `local.ts`.
 */
export interface ObjectStorage {
  putObject(input: PutObjectInput): Promise<StoredObject>;
  getObject(key: string): Promise<ObjectData | null>;
  headObject(key: string): Promise<StoredObject | null>;
  deleteObject(key: string): Promise<void>;
  deleteObjects(keys: readonly string[]): Promise<void>;
  /** List object keys under a prefix (used by expiry cleanup). */
  listKeys(prefix: string): Promise<string[]>;
  getSignedDownloadUrl(key: string, options?: SignedUrlOptions): Promise<SignedUrl>;
}
