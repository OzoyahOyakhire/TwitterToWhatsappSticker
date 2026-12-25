import { loadServerConfig, type ServerConfig } from "@whatsapp-sticker/backend/config";
import { createDatabase, type DatabaseHandle } from "@whatsapp-sticker/backend/db";
import {
  createConversionQueue,
  createExtractionQueue,
  type ConversionQueue,
  type ExtractionQueue,
} from "@whatsapp-sticker/backend/queue";
import { RedisRateLimiter, type RateLimiter } from "@whatsapp-sticker/backend/rate-limit";
import { createObjectStorage } from "@whatsapp-sticker/backend/storage";
import type { ObjectStorage } from "@whatsapp-sticker/shared";

/**
 * Server-only singletons for the web app. Everything is created lazily on the
 * first API request so `next build` and static pages never need runtime
 * secrets or database connectivity.
 */
export interface ServerServices {
  config: ServerConfig;
  database: DatabaseHandle;
  storage: ObjectStorage;
  queue: ConversionQueue;
  extractionQueue: ExtractionQueue;
  limiter: RateLimiter;
}

interface ServicesGlobal {
  __whatsappStickerWebServices?: Promise<ServerServices>;
}

const globalStore = globalThis as unknown as ServicesGlobal;

async function createServices(): Promise<ServerServices> {
  const config = loadServerConfig(process.env);
  const database = createDatabase(config.database.url, { ssl: config.database.ssl, max: 5 });
  const storage = createObjectStorage(config.storage);
  const queue = createConversionQueue(config.redis.url);
  const extractionQueue = createExtractionQueue(config.redis.url);
  const limiter = new RedisRateLimiter({ redisUrl: config.redis.url });
  return { config, database, storage, queue, extractionQueue, limiter };
}

export function getServices(): Promise<ServerServices> {
  if (!globalStore.__whatsappStickerWebServices) {
    // Don't cache a failed initialization (e.g. a transient DNS error on first boot).
    globalStore.__whatsappStickerWebServices = createServices().catch((error: unknown) => {
      globalStore.__whatsappStickerWebServices = undefined;
      throw error;
    });
  }
  return globalStore.__whatsappStickerWebServices;
}
