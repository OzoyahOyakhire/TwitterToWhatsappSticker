import { LocalObjectStorage, type ObjectStorage } from "@whatsapp-sticker/shared";
import type { StorageConfig } from "../config";
import { R2ObjectStorage, type R2ObjectStorageOptions } from "./r2";

export interface CreateObjectStorageOverrides {
  /** Test seam forwarded to `R2ObjectStorage`. */
  r2?: Partial<Pick<R2ObjectStorageOptions, "client" | "presign" | "now">>;
}

/**
 * Build the storage adapter selected by configuration: private Cloudflare R2
 * in production, `LocalObjectStorage` for local development and tests.
 */
export function createObjectStorage(
  storage: StorageConfig,
  overrides: CreateObjectStorageOverrides = {},
): ObjectStorage {
  if (storage.driver === "r2") {
    return new R2ObjectStorage({
      bucket: storage.bucket,
      endpoint: storage.endpoint,
      accessKeyId: storage.accessKeyId,
      secretAccessKey: storage.secretAccessKey,
      forcePathStyle: storage.forcePathStyle,
      ...overrides.r2,
    });
  }
  return new LocalObjectStorage({
    rootDir: storage.localDir,
    signingSecret: storage.signingSecret,
    publicPath: storage.publicPath,
  });
}
