export function formatBytes(bytes: number | null | undefined): string {
  if (bytes === null || bytes === undefined || !Number.isFinite(bytes) || bytes < 0) return "—";
  if (bytes < 1024) return `${bytes} B`;
  const kb = bytes / 1024;
  if (kb < 1024) return `${kb >= 100 ? Math.round(kb) : kb.toFixed(1)} KB`;
  return `${(kb / 1024).toFixed(1)} MB`;
}

export function formatSeconds(seconds: number | null | undefined): string {
  if (seconds === null || seconds === undefined || !Number.isFinite(seconds)) return "—";
  return `${seconds.toFixed(seconds < 10 ? 2 : 1)} s`;
}

export function formatShortDate(iso: string): string {
  const date = new Date(iso);
  if (Number.isNaN(date.getTime())) return "";
  return date.toLocaleDateString(undefined, { month: "short", day: "numeric" });
}

/** Seconds left until `iso`, floored at zero. */
export function secondsUntil(iso: string | null | undefined): number | null {
  if (!iso) return null;
  const target = new Date(iso).getTime();
  if (Number.isNaN(target)) return null;
  return Math.max(0, Math.ceil((target - Date.now()) / 1000));
}

export function formatCountdown(totalSeconds: number): string {
  const seconds = Math.max(0, Math.floor(totalSeconds));
  const minutes = Math.floor(seconds / 60);
  const rest = seconds % 60;
  if (minutes >= 60) {
    const hours = Math.floor(minutes / 60);
    return `${hours}h ${minutes % 60}m`;
  }
  if (minutes > 0) return `${minutes}m ${String(rest).padStart(2, "0")}s`;
  return `${rest}s`;
}

export interface FriendlyError {
  title: string;
  message: string;
}

/** User-facing copy for the API error codes a conversion job can end with. */
export function friendlyJobError(code: string | null | undefined, fallbackMessage?: string | null): FriendlyError {
  switch (code) {
    case "UNSUPPORTED_FORMAT":
    case "NOT_ANIMATED":
      return {
        title: "That source isn't an animation we can use",
        message:
          "Upload an MP4, WebM, animated GIF or animated PNG with more than one frame. Static images and audio-only files can't become animated stickers.",
      };
    case "FILE_TOO_LARGE":
      return {
        title: "That file is too large",
        message: "The source needs to stay under 25 MB. Trim it down and try again.",
      };
    case "SOURCE_TOO_LONG":
      return {
        title: "That video is too long",
        message: "Videos longer than 3 minutes aren't supported. Trim it and try again.",
      };
    case "STICKER_TOO_LARGE":
      return {
        title: "We couldn't squeeze it under 500 KB",
        message: "Try a shorter clip, or one with less fine detail and fast motion.",
      };
    case "CONVERSION_TIMEOUT":
      return {
        title: "The conversion took too long",
        message: "Try a shorter clip or a lower-resolution source.",
      };
    case "EXTRACTION_DISABLED":
      return {
        title: "Link extraction is turned off",
        message: "This server has link extraction disabled. Download the animation and upload the file instead.",
      };
    case "EXTRACTION_FAILED":
      return {
        title: "We couldn't fetch an animation from that link",
        message:
          "The post may be private or unsupported, or the downloader service may be busy. Try again, or download it and upload the file.",
      };
    case "UNSAFE_URL":
    case "INVALID_URL":
      return {
        title: "That link can't be used",
        message: "Paste a public http(s) link to a post or animation.",
      };
    case "EXPIRED":
      return {
        title: "This job expired",
        message: "Temporary files are removed after a while. Start a new conversion.",
      };
    case "NOT_FOUND":
      return {
        title: "We couldn't find that job",
        message: "The link may be wrong, or the sticker was deleted.",
      };
    case "RATE_LIMITED":
      return {
        title: "One moment — too many requests",
        message: "Wait a little and try again.",
      };
    case "CONVERSION_FAILED":
      return {
        title: "The conversion failed",
        message: fallbackMessage || "Something went wrong while encoding this clip. Try again or use a different file.",
      };
    default:
      return {
        title: "Something went wrong",
        message: fallbackMessage || "Please try again in a moment.",
      };
  }
}
