const WINDOWS_RESERVED_NAMES = new Set([
  "con",
  "prn",
  "aux",
  "nul",
  "com1",
  "com2",
  "com3",
  "com4",
  "com5",
  "com6",
  "com7",
  "com8",
  "com9",
  "lpt1",
  "lpt2",
  "lpt3",
  "lpt4",
  "lpt5",
  "lpt6",
  "lpt7",
  "lpt8",
  "lpt9",
]);

const MAX_FILENAME_LENGTH = 80;

function truncateMiddle(value: string, maxLength: number): string {
  if (value.length <= maxLength) return value;
  const keepStart = Math.max(1, Math.ceil((maxLength - 1) / 2));
  const keepEnd = Math.max(0, maxLength - 1 - keepStart);
  const head = value.slice(0, keepStart);
  const tail = keepEnd > 0 ? value.slice(value.length - keepEnd) : "";
  return `${head}~${tail}`;
}

/**
 * Produce a safe, display/storage-only filename from an untrusted original.
 *
 * - Drops every directory component (both `/` and `\` separators).
 * - Removes control characters, NUL, bidi overrides and path metacharacters.
 * - Allows only `[A-Za-z0-9._-]`; everything else becomes `_`.
 * - Collapses dot runs so `..` and hidden-file prefixes cannot survive.
 * - Avoids reserved Windows device names and bounds the total length.
 *
 * The result is never concatenated into a filesystem path directly; stored
 * objects are addressed by server-generated keys.
 */
export function sanitizeFilename(originalName: unknown, maxLength = MAX_FILENAME_LENGTH): string {
  const raw = typeof originalName === "string" ? originalName : "";
  const limit = Math.max(8, Math.min(maxLength, 120));

  // Treat both separators as path delimiters, then keep only the last segment.
  const lastSegment = raw.replace(/\\/g, "/").split("/").pop() ?? "";

  // Strip control characters, zero-width and bidi-override characters.
  const withoutInvisible = lastSegment
    // eslint-disable-next-line no-control-regex
    .replace(/[\u0000-\u001f\u007f-\u009f\u200b-\u200f\u202a-\u202e\u2066-\u2069\ufeff]/g, "")
    .normalize("NFKC");

  let cleaned = withoutInvisible
    .replace(/[^A-Za-z0-9._-]+/g, "_")
    .replace(/_+/g, "_")
    .replace(/\.{2,}/g, ".")
    .replace(/^[._-]+/, "")
    .replace(/[._-]+$/, "");

  if (!cleaned) return "file";

  // Split extension (only the final dot counts).
  const dotIndex = cleaned.lastIndexOf(".");
  const hasExtension = dotIndex > 0 && dotIndex < cleaned.length - 1;
  let stem = hasExtension ? cleaned.slice(0, dotIndex) : cleaned;
  const extension = hasExtension ? cleaned.slice(dotIndex + 1).slice(0, 12) : "";

  // Separators before the extension must not leave a trailing punctuation mark.
  stem = stem.replace(/[_-]+$/, "");
  if (!stem) stem = "file";

  if (WINDOWS_RESERVED_NAMES.has(stem.toLowerCase())) {
    stem = `_${stem}`;
  }

  // Bound the stem with a visible middle marker so the full filename
  // (including the extension) fits inside the limit.
  const suffixLength = extension ? extension.length + 1 : 0;
  const stemBudget = Math.max(1, limit - suffixLength);
  if (stem.length > stemBudget) {
    stem = stemBudget >= 3 ? truncateMiddle(stem, stemBudget) : stem.slice(0, stemBudget);
  }

  const assembled = extension ? `${stem}.${extension}` : stem;
  // A middle-truncated stem could theoretically collide with a device name
  // only when the whole stem is short; keep the defensive final check.
  const finalStem = (extension ? assembled.slice(0, -(extension.length + 1)) : assembled).trim();
  if (WINDOWS_RESERVED_NAMES.has(finalStem.toLowerCase())) {
    return `_${assembled}`;
  }
  return assembled || "file";
}

/** Lowercase extension without the dot, or empty string. */
export function getFileExtension(filename: string): string {
  const base = filename.split("/").pop() ?? "";
  const dot = base.lastIndexOf(".");
  if (dot <= 0 || dot === base.length - 1) return "";
  return base.slice(dot + 1).toLowerCase();
}
