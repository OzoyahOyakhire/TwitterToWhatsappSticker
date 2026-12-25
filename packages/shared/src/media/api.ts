import { z } from "zod";
import { conversionDtoSchema, stickerDtoSchema } from "./schemas";

/**
 * Wire contracts for the JSON API. Timestamps are ISO-8601 strings and all
 * media URLs are short-lived signed URLs, never durable bucket URLs.
 */

/** `POST /api/convert` → 202. `deleteToken` is shown only in this response. */
export const convertResponseSchema = z.object({
  conversion: conversionDtoSchema,
  deleteToken: z.string().regex(/^[0-9a-f]{64}$/i),
});
export type ConvertResponse = z.infer<typeof convertResponseSchema>;

/** `POST /api/extract` → 202. Same shape as `/api/convert`. */
export const extractResponseSchema = convertResponseSchema;
export type ExtractResponse = ConvertResponse;

/** `GET /api/jobs/:id` → 200. */
export const jobResponseSchema = z.object({
  conversion: conversionDtoSchema,
  sticker: stickerDtoSchema.nullable(),
});
export type JobResponse = z.infer<typeof jobResponseSchema>;

/** `GET /api/stickers/:id` → 200. */
export const stickerResponseSchema = stickerDtoSchema;
export type StickerResponse = z.infer<typeof stickerResponseSchema>;

/** `DELETE /api/stickers/:id` → 200. */
export const deleteStickerResponseSchema = z.object({
  deleted: z.literal(true),
  id: z.string(),
});
export type DeleteStickerResponse = z.infer<typeof deleteStickerResponseSchema>;
