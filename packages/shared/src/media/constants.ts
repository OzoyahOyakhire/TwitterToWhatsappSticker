/**
 * WhatsApp animated-sticker contract.
 *
 * These values are product constraints, not tuning knobs. WhatsApp accepts
 * animated WebP stickers that are 512x512, at most 500 KB and at most 10
 * seconds long. Anything that cannot be made to fit inside these limits is a
 * failed conversion, never a silently oversized file.
 */
export const STICKER_SPEC = {
  width: 512,
  height: 512,
  maxBytes: 500 * 1024,
  maxDurationSeconds: 10,
  container: "webp",
  contentType: "image/webp",
  fileExtension: "webp",
  animated: true,
} as const;

/** Accepted source kinds. The worker probes the real bytes, never the label. */
export const SOURCE_FORMATS = ["mp4", "webm", "gif", "apng"] as const;
export type SourceFormat = (typeof SOURCE_FORMATS)[number];

export const SOURCE_FORMAT_INFO: Record<
  SourceFormat,
  { extension: string; mimeTypes: readonly string[]; label: string }
> = {
  mp4: {
    extension: "mp4",
    mimeTypes: ["video/mp4"],
    label: "MP4 video",
  },
  webm: {
    extension: "webm",
    mimeTypes: ["video/webm"],
    label: "WebM video",
  },
  gif: {
    extension: "gif",
    mimeTypes: ["image/gif"],
    label: "Animated GIF",
  },
  apng: {
    extension: "apng",
    mimeTypes: ["image/apng", "image/png"],
    label: "Animated PNG",
  },
};

export const ACCEPTED_SOURCE_MIME_TYPES: readonly string[] = [
  ...new Set(SOURCE_FORMATS.flatMap((format) => SOURCE_FORMAT_INFO[format].mimeTypes)),
];

export const ACCEPTED_SOURCE_EXTENSIONS: readonly string[] = [
  ...new Set(SOURCE_FORMATS.map((format) => SOURCE_FORMAT_INFO[format].extension)),
];

/**
 * Limits for raw user uploads. This is only the first gate: the worker also
 * caps probe duration and enforces FFmpeg resource limits.
 */
export const UPLOAD_LIMITS = {
  maxSourceBytes: 25 * 1024 * 1024,
  /** Sources longer than this are rejected before any frame is decoded. */
  maxSourceDurationSeconds: 180,
  /** Sticker output trims the source to STICKER_SPEC.maxDurationSeconds. */
  trimToMaxDuration: true,
} as const;

/**
 * Retention policy.
 *
 * - Finished stickers persist until the owner deletes them.
 * - Raw uploads, extracted media, intermediates and abandoned jobs expire.
 */
export const RETENTION = {
  temporaryAssetHours: 24,
  abandonedJobHours: 24,
  /** Signed download URLs are short-lived even for persistent stickers. */
  signedUrlTtlSeconds: 5 * 60,
  cleanupIntervalMinutes: 15,
  cleanupBatchSize: 100,
} as const;

export const DEFAULT_EXPIRY_MS = RETENTION.temporaryAssetHours * 60 * 60 * 1000;

export function isWithinStickerLimits(input: {
  width: number;
  height: number;
  bytes: number;
  durationSeconds: number;
}): boolean {
  return (
    input.width === STICKER_SPEC.width &&
    input.height === STICKER_SPEC.height &&
    input.bytes > 0 &&
    input.bytes <= STICKER_SPEC.maxBytes &&
    input.durationSeconds > 0 &&
    input.durationSeconds <= STICKER_SPEC.maxDurationSeconds + 0.05
  );
}
