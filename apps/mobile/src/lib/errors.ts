export interface FriendlyError {
  title: string;
  message: string;
}

/** User-facing copy for the API error codes a conversion job can end with. Mirrors the web app. */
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
