import { UPLOAD_LIMITS } from "@whatsapp-sticker/shared/media";

/** A clip chosen from the gallery, the file picker or received via the share sheet. */
export interface Clip {
  uri: string;
  name: string;
  /** Size in bytes when the picker reported one. */
  size: number | null;
  mimeType: string | null;
  kind: "video" | "image" | "file";
  /** Where the clip came from, for copy and analytics-free debugging. */
  origin?: "gallery" | "files" | "share";
}

export const MAX_UPLOAD_MB = Math.floor(UPLOAD_LIMITS.maxSourceBytes / (1024 * 1024));

/** Picker filter for documents: videos and animated images. */
export const CLIP_DOCUMENT_TYPES = ["video/*", "image/*"];

export const TRIM_OPTIONS = [
  { seconds: 10, label: "10 s" },
  { seconds: 5, label: "5 s" },
  { seconds: 3, label: "3 s" },
] as const;

const MIME_BY_EXTENSION: Record<string, string> = {
  mp4: "video/mp4",
  m4v: "video/mp4",
  mov: "video/quicktime",
  webm: "video/webm",
  mkv: "video/x-matroska",
  "3gp": "video/3gpp",
  gif: "image/gif",
  apng: "image/apng",
  png: "image/png",
  webp: "image/webp",
  avif: "image/avif",
};

export function guessMimeType(name: string): string {
  const extension = name.split(".").pop()?.toLowerCase() ?? "";
  return MIME_BY_EXTENSION[extension] ?? "application/octet-stream";
}

/** "file:///.../ImagePicker/abc-uuid.mp4" → "abc-uuid.mp4" (used only as a fallback name). */
export function fallbackNameFromUri(uri: string, fallback = "clip"): string {
  try {
    const clean = uri.split("?")[0] ?? uri;
    const last = clean.split("/").pop();
    return last && last.length > 0 ? decodeURIComponent(last) : fallback;
  } catch {
    return fallback;
  }
}

export function kindFromMime(mimeType: string | null | undefined, name?: string): Clip["kind"] {
  const mime = (mimeType ?? "").toLowerCase();
  if (mime.startsWith("video/")) return "video";
  if (mime.startsWith("image/")) return "image";
  const guessed = guessMimeType(name ?? "");
  if (guessed.startsWith("video/")) return "video";
  if (guessed.startsWith("image/")) return "image";
  return "file";
}

/** Human label for a sticker saved from a clip: file name without extension, or host name. */
export function labelForClip(clip: Clip): string {
  return clip.name.replace(/\.[A-Za-z0-9]{1,5}$/, "").slice(0, 60) || "clip";
}

export function labelForLink(url: string): string {
  try {
    return new URL(url).hostname.replace(/^www\./, "");
  } catch {
    return "Link";
  }
}

/** Find the first http(s) URL inside shared text, if there is one. */
export function extractFirstLink(text: string | null | undefined): string | null {
  if (!text) return null;
  const match = text.match(/https?:\/\/[^\s<>"']+/i);
  if (!match) return null;
  return (match[0] ?? "").replace(/[).,;!?]+$/, "");
}

/** Validate a picked / shared clip before upload. Returns an error message or null. */
export function validateClip(clip: Clip): { title: string; message: string; code?: string } | null {
  if (clip.size === 0) {
    return { title: "That file is empty", message: "Pick an animation with moving frames." };
  }
  if (clip.size !== null && clip.size > UPLOAD_LIMITS.maxSourceBytes) {
    return {
      title: "That file is too large",
      message: `The source needs to stay under ${MAX_UPLOAD_MB} MB. Trim it down and try again.`,
      code: "FILE_TOO_LARGE",
    };
  }
  return null;
}
