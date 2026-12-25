import type { ApiErrorCode } from "@whatsapp-sticker/shared";

export interface WorkerErrorOptions {
  retryable?: boolean;
  details?: Record<string, unknown>;
  cause?: unknown;
}

/**
 * Base class for every failure the worker maps onto the public API error
 * contract. `code` is safe to return to clients; `retryable` tells the queue
 * whether another attempt could plausibly succeed.
 */
export class WorkerError extends Error {
  readonly code: ApiErrorCode;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(code: ApiErrorCode, message: string, options: WorkerErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = new.target.name;
    this.code = code;
    this.retryable = options.retryable ?? false;
    if (options.details !== undefined) this.details = options.details;
  }
}

export class InvalidJobError extends WorkerError {
  constructor(message = "The conversion job payload is invalid", options: WorkerErrorOptions = {}) {
    super("INVALID_REQUEST", message, options);
  }
}

export class UnsupportedFormatError extends WorkerError {
  constructor(message = "The source media format is not supported", options: WorkerErrorOptions = {}) {
    super("UNSUPPORTED_FORMAT", message, options);
  }
}

export class NotAnimatedError extends WorkerError {
  constructor(message = "The source does not contain an animation", options: WorkerErrorOptions = {}) {
    super("NOT_ANIMATED", message, options);
  }
}

export class SourceNotFoundError extends WorkerError {
  constructor(message = "The source media could not be found", options: WorkerErrorOptions = {}) {
    super("NOT_FOUND", message, options);
  }
}

export class FileTooLargeError extends WorkerError {
  constructor(message = "The source file exceeds the size limit", options: WorkerErrorOptions = {}) {
    super("FILE_TOO_LARGE", message, options);
  }
}

export class SourceTooLongError extends WorkerError {
  constructor(message = "The source video is longer than supported", options: WorkerErrorOptions = {}) {
    super("SOURCE_TOO_LONG", message, options);
  }
}

export class StickerTooLargeError extends WorkerError {
  constructor(message = "The sticker could not be compressed below the size limit", options: WorkerErrorOptions = {}) {
    super("STICKER_TOO_LARGE", message, options);
  }
}

export class ConversionTimeoutError extends WorkerError {
  constructor(message = "The conversion timed out", options: WorkerErrorOptions = {}) {
    super("CONVERSION_TIMEOUT", message, options);
  }
}

export class ConversionFailedError extends WorkerError {
  constructor(message = "The conversion failed", options: WorkerErrorOptions = {}) {
    super("CONVERSION_FAILED", message, options);
  }
}

export class StorageError extends WorkerError {
  constructor(message = "Object storage is unavailable", options: WorkerErrorOptions = {}) {
    super("STORAGE_ERROR", message, { retryable: true, ...options });
  }
}

export interface FfmpegFailureContext {
  stage: "probe" | "convert";
  exitCode?: number | null;
}

/**
 * Substrings printed by FFmpeg/FFprobe when the *input* is unreadable. Anything
 * else (filter failures, encoder OOM, …) is our problem and stays a generic
 * conversion failure.
 */
const UNSUPPORTED_SOURCE_HINTS: readonly string[] = [
  "invalid data found when processing input",
  "moov atom not found",
  "could not find codec parameters",
  "unknown decoder",
  "decoder not found",
  "no decoder found",
  "decoding requested, but no decoder",
  "could not open codec",
  "error while decoding stream",
  "truncated",
  "error reading header",
  "does not contain any stream",
];

export function isUnsupportedSourceMessage(stderr: string): boolean {
  const normalized = stderr.toLowerCase();
  return UNSUPPORTED_SOURCE_HINTS.some((hint) => normalized.includes(hint));
}

/**
 * Map a non-zero FFmpeg/FFprobe exit onto a typed error. Raw stderr is never
 * copied into `details` because it may contain temp paths or codec internals.
 */
export function mapFfmpegFailure(stderr: string, context: FfmpegFailureContext): WorkerError {
  const details: Record<string, unknown> = { stage: context.stage };
  if (typeof context.exitCode === "number") details.exitCode = context.exitCode;
  if (isUnsupportedSourceMessage(stderr)) {
    return new UnsupportedFormatError("The source media is corrupt, truncated or not in a supported format", {
      details,
    });
  }
  return new ConversionFailedError("FFmpeg could not process the source media", { details });
}
