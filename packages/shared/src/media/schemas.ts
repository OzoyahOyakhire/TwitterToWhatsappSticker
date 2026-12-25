import { z } from "zod";
import { assertValidObjectKey } from "../storage/keys";
import { SOURCE_FORMATS } from "./constants";

/** Lifecycle of a conversion row. */
export const CONVERSION_STATUSES = [
  "pending",
  "queued",
  "processing",
  "completed",
  "failed",
  "expired",
] as const;
export const conversionStatusSchema = z.enum(CONVERSION_STATUSES);
export type ConversionStatus = z.infer<typeof conversionStatusSchema>;

export const TERMINAL_CONVERSION_STATUSES: readonly ConversionStatus[] = [
  "completed",
  "failed",
  "expired",
];

export function isTerminalConversionStatus(status: ConversionStatus): boolean {
  return TERMINAL_CONVERSION_STATUSES.includes(status);
}

export const sourceFormatSchema = z.enum(SOURCE_FORMATS);
export type SourceFormatValue = z.infer<typeof sourceFormatSchema>;

/** Error codes shared by API routes and the worker. */
export const API_ERROR_CODES = [
  "INVALID_REQUEST",
  "INVALID_URL",
  "UNSAFE_URL",
  "UNSUPPORTED_FORMAT",
  "FILE_TOO_LARGE",
  "SOURCE_TOO_LONG",
  "NOT_ANIMATED",
  "EXTRACTION_DISABLED",
  "EXTRACTION_FAILED",
  "RATE_LIMITED",
  "FORBIDDEN",
  "NOT_FOUND",
  "EXPIRED",
  "CONFLICT",
  "STICKER_TOO_LARGE",
  "CONVERSION_FAILED",
  "CONVERSION_TIMEOUT",
  "STORAGE_ERROR",
  "INTERNAL_ERROR",
] as const;
export const apiErrorCodeSchema = z.enum(API_ERROR_CODES);
export type ApiErrorCode = z.infer<typeof apiErrorCodeSchema>;

export const apiErrorSchema = z.object({
  error: z.object({
    code: apiErrorCodeSchema,
    message: z.string(),
    details: z.record(z.string(), z.unknown()).optional(),
  }),
});
export type ApiError = z.infer<typeof apiErrorSchema>;

/** Identifier format used for conversions, stickers and jobs. */
export const entityIdSchema = z
  .string()
  .regex(/^[0-9a-f]{8}-[0-9a-f]{4}-[1-8][0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i, "Invalid id");

/**
 * JSON contract for a conversion as exposed by the API. The database uses the
 * snake_case columns: id, source_url, source_platform, status,
 * original_media_url, output_media_url, original_size, output_size, duration,
 * created_at, expires_at.
 */
export const conversionDtoSchema = z.object({
  id: entityIdSchema,
  sourceUrl: z.string().nullable(),
  sourcePlatform: z.string().nullable(),
  status: conversionStatusSchema,
  originalMediaUrl: z.string().nullable(),
  outputMediaUrl: z.string().nullable(),
  originalSize: z.number().int().nonnegative().nullable(),
  outputSize: z.number().int().nonnegative().nullable(),
  duration: z.number().nonnegative().nullable(),
  createdAt: z.string(),
  expiresAt: z.string().nullable(),
  errorCode: apiErrorCodeSchema.nullable(),
  errorMessage: z.string().nullable(),
});
export type ConversionDto = z.infer<typeof conversionDtoSchema>;

export const stickerDtoSchema = z.object({
  id: entityIdSchema,
  conversionId: entityIdSchema,
  url: z.string(),
  size: z.number().int().positive(),
  width: z.literal(512),
  height: z.literal(512),
  durationSeconds: z.number().positive(),
  createdAt: z.string(),
  expiresAt: z.string().nullable(),
});
export type StickerDto = z.infer<typeof stickerDtoSchema>;

/** Request body for `POST /api/extract`. */
export const extractRequestSchema = z.object({
  url: z.string().trim().min(8).max(2048),
});
export type ExtractRequest = z.infer<typeof extractRequestSchema>;

/** Payload enqueued for the worker after an upload or extraction. */
export const conversionJobSchema = z.object({
  conversionId: entityIdSchema,
  sourceKey: z
    .string()
    .min(1)
    .refine((key) => {
      try {
        assertValidObjectKey(key);
        return true;
      } catch {
        return false;
      }
    }, "Invalid object key"),
  sourceFormat: sourceFormatSchema,
  trimToSeconds: z.number().positive().max(60),
});
export type ConversionJob = z.infer<typeof conversionJobSchema>;

/** Payload enqueued for the worker when a pasted link must be turned into source media. */
export const extractionJobSchema = z.object({
  conversionId: entityIdSchema,
  url: z.string().trim().min(8).max(2048),
});
export type ExtractionJob = z.infer<typeof extractionJobSchema>;

export const normalizeFilenameForDisplay = (name: string | null | undefined): string | null => {
  if (!name) return null;
  const trimmed = name.trim();
  return trimmed.length > 0 ? trimmed.slice(0, 200) : null;
};
