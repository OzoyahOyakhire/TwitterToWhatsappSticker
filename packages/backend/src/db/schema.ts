import { CONVERSION_STATUSES, SOURCE_FORMATS } from "@whatsapp-sticker/shared";
import {
  boolean,
  doublePrecision,
  index,
  integer,
  pgTable,
  text,
  timestamp,
  uniqueIndex,
  uuid,
} from "drizzle-orm/pg-core";

/**
 * `conversions` keeps the contract columns:
 *   id, source_url, source_platform, status, original_media_url,
 *   output_media_url, original_size, output_size, duration, created_at, expires_at
 *
 * Semantics:
 * - `original_media_url` / `output_media_url` store the durable private object
 *   key (the bucket is never public). API responses swap them for short-lived
 *   signed URLs.
 * - `expires_at` is when the temporary source/intermediate assets expire.
 *   Finished stickers live in `stickers` and persist until deleted.
 * - `source_format`, `error_code`, `error_message`, `updated_at`,
 *   `completed_at`, `assets_cleaned_at` and `trim_to_seconds` are operational
 *   columns added on top of the contract. `assets_cleaned_at` is set once the
 *   cleanup job has removed the conversion's temporary objects under
 *   `conversions/<id>/`. `trim_to_seconds` persists the requested sticker
 *   length so the Postgres queue driver can rebuild the conversion job from
 *   the row alone (null means the default 10 s).
 */
export const conversions = pgTable(
  "conversions",
  {
    id: uuid("id").primaryKey(),
    sourceUrl: text("source_url"),
    sourcePlatform: text("source_platform"),
    status: text("status", { enum: CONVERSION_STATUSES }).notNull().default("pending"),
    originalMediaUrl: text("original_media_url"),
    outputMediaUrl: text("output_media_url"),
    originalSize: integer("original_size"),
    outputSize: integer("output_size"),
    duration: doublePrecision("duration"),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    expiresAt: timestamp("expires_at", { withTimezone: true, mode: "date" }),
    sourceFormat: text("source_format", { enum: SOURCE_FORMATS }),
    errorCode: text("error_code"),
    errorMessage: text("error_message"),
    updatedAt: timestamp("updated_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
    completedAt: timestamp("completed_at", { withTimezone: true, mode: "date" }),
    assetsCleanedAt: timestamp("assets_cleaned_at", { withTimezone: true, mode: "date" }),
    trimToSeconds: doublePrecision("trim_to_seconds"),
  },
  (table) => [
    index("conversions_status_idx").on(table.status),
    index("conversions_expires_at_idx").on(table.expiresAt),
    index("conversions_created_at_idx").on(table.createdAt),
  ],
);

/**
 * Finished stickers. A row exists only while `stickers/<id>/sticker.webp`
 * exists in object storage; deleting the sticker removes both.
 */
export const stickers = pgTable(
  "stickers",
  {
    id: uuid("id").primaryKey(),
    conversionId: uuid("conversion_id")
      .notNull()
      .references(() => conversions.id, { onDelete: "cascade" }),
    objectKey: text("object_key").notNull(),
    sizeBytes: integer("size_bytes").notNull(),
    width: integer("width").notNull(),
    height: integer("height").notNull(),
    durationSeconds: doublePrecision("duration_seconds").notNull(),
    frameCount: integer("frame_count").notNull(),
    hasAlpha: boolean("has_alpha").notNull().default(false),
    createdAt: timestamp("created_at", { withTimezone: true, mode: "date" }).notNull().defaultNow(),
  },
  (table) => [
    uniqueIndex("stickers_object_key_idx").on(table.objectKey),
    index("stickers_conversion_id_idx").on(table.conversionId),
  ],
);

/**
 * Fixed-window counters used by the Postgres rate limiter
 * (`QUEUE_DRIVER=postgres`). Shared by every web instance, so rate limits hold
 * across Vercel serverless instances and cold starts. Expired rows are pruned
 * by the limiter itself.
 */
export const rateLimits = pgTable(
  "rate_limits",
  {
    key: text("key").primaryKey(),
    count: integer("count").notNull(),
    resetAt: timestamp("reset_at", { withTimezone: true, mode: "date" }).notNull(),
  },
  (table) => [index("rate_limits_reset_at_idx").on(table.resetAt)],
);

export type ConversionRow = typeof conversions.$inferSelect;
export type NewConversionRow = typeof conversions.$inferInsert;
export type StickerRow = typeof stickers.$inferSelect;
export type NewStickerRow = typeof stickers.$inferInsert;
