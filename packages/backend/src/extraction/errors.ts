import type { ApiErrorCode } from "@whatsapp-sticker/shared";

/** API error codes the extraction flow can produce. */
export type ExtractionErrorCode = Extract<
  ApiErrorCode,
  | "INVALID_URL"
  | "UNSAFE_URL"
  | "EXTRACTION_DISABLED"
  | "EXTRACTION_FAILED"
  | "UNSUPPORTED_FORMAT"
  | "FILE_TOO_LARGE"
>;

export interface ExtractionErrorOptions {
  retryable?: boolean;
  details?: Record<string, unknown>;
  cause?: unknown;
}

/**
 * Typed failure for URL validation and link extraction. Messages are safe to
 * return to API clients; response bodies and upstream details stay in `cause`.
 */
export class ExtractionError extends Error {
  readonly code: ExtractionErrorCode;
  readonly retryable: boolean;
  readonly details?: Record<string, unknown>;

  constructor(code: ExtractionErrorCode, message: string, options: ExtractionErrorOptions = {}) {
    super(message, options.cause === undefined ? undefined : { cause: options.cause });
    this.name = "ExtractionError";
    this.code = code;
    this.retryable = options.retryable ?? false;
    if (options.details !== undefined) this.details = options.details;
  }
}
