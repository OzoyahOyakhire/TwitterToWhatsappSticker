import type { SourceFormat } from "@whatsapp-sticker/shared";
import {
  ConversionFailedError,
  ConversionTimeoutError,
  NotAnimatedError,
  UnsupportedFormatError,
  WorkerError,
  mapFfmpegFailure,
} from "./errors";
import { runFfprobe } from "./ffmpeg";

export const DEFAULT_PROBE_TIMEOUT_MS = 20_000;

export interface ProbeStream {
  index?: number;
  codecName?: string;
  codecType?: string;
  codecTagString?: string;
  width?: number;
  height?: number;
  pixelFormat?: string;
  avgFrameRate?: string;
  rFrameRate?: string;
  durationSeconds?: number;
  nbFrames?: number;
  nbReadPackets?: number;
  attachedPic: boolean;
  tags: Record<string, string>;
}

export interface ProbeFormat {
  formatName?: string;
  durationSeconds?: number;
  sizeBytes?: number;
  tags: Record<string, string>;
}

export interface ProbeResult {
  streams: ProbeStream[];
  format: ProbeFormat;
}

export interface SourceSummary {
  format: SourceFormat;
  containerFormat: string;
  streamIndex: number;
  codec: string;
  width?: number;
  height?: number;
  pixelFormat?: string;
  fps?: number;
  durationSeconds: number;
  frameCount?: number;
  /** WebM streams can set `alpha_mode=1` even when the pixel format looks opaque. */
  explicitAlpha: boolean;
  /**
   * The source is known to carry alpha, so the converted sticker must too.
   * Only unambiguous signals set this (WebM `alpha_mode`, or an alpha pixel
   * format on a video stream).
   */
  alphaRequired: boolean;
  /**
   * The filter chain must keep an alpha channel. GIF and APNG always decode to
   * an alpha-capable pixel format (BGRA/RGBA) even when every pixel is opaque,
   * so alpha is encoded for them and dropped by libwebp only if unused.
   */
  encodeWithAlpha: boolean;
  hasAudio: boolean;
}

function asRecord(value: unknown): Record<string, unknown> | null {
  return typeof value === "object" && value !== null && !Array.isArray(value)
    ? (value as Record<string, unknown>)
    : null;
}

function asString(value: unknown): string | undefined {
  if (typeof value === "string") return value;
  if (typeof value === "number" && Number.isFinite(value)) return String(value);
  return undefined;
}

function asNumber(value: unknown): number | undefined {
  if (typeof value === "number") return Number.isFinite(value) ? value : undefined;
  if (typeof value !== "string") return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  const parsed = Number(trimmed);
  return Number.isFinite(parsed) ? parsed : undefined;
}

function asInteger(value: unknown): number | undefined {
  const parsed = asNumber(value);
  return parsed === undefined ? undefined : Math.trunc(parsed);
}

function parseTags(value: unknown): Record<string, string> {
  const record = asRecord(value);
  const tags: Record<string, string> = {};
  if (!record) return tags;
  for (const [key, raw] of Object.entries(record)) {
    const text = asString(raw);
    if (text !== undefined) tags[key.toLowerCase()] = text;
  }
  return tags;
}

/**
 * Parse `ffprobe -print_format json` output defensively. Missing or unexpected
 * members become `undefined` instead of crashing the worker.
 */
export function parseProbeJson(raw: string): ProbeResult {
  let parsed: unknown;
  try {
    parsed = JSON.parse(raw);
  } catch (error) {
    throw new UnsupportedFormatError("FFprobe did not return readable media information", { cause: error });
  }
  const root = asRecord(parsed);
  if (!root) throw new UnsupportedFormatError("FFprobe returned an unexpected response");

  const streams: ProbeStream[] = [];
  const rawStreams = Array.isArray(root.streams) ? root.streams : [];
  for (const entry of rawStreams) {
    const record = asRecord(entry);
    if (!record) continue;
    const disposition = asRecord(record.disposition);
    streams.push({
      index: asInteger(record.index),
      codecName: asString(record.codec_name),
      codecType: asString(record.codec_type),
      codecTagString: asString(record.codec_tag_string),
      width: asInteger(record.width),
      height: asInteger(record.height),
      pixelFormat: asString(record.pix_fmt),
      avgFrameRate: asString(record.avg_frame_rate),
      rFrameRate: asString(record.r_frame_rate),
      durationSeconds: asNumber(record.duration),
      nbFrames: asInteger(record.nb_frames),
      nbReadPackets: asInteger(record.nb_read_packets),
      attachedPic: asInteger(disposition?.attached_pic) === 1,
      tags: parseTags(record.tags),
    });
  }

  const formatRecord = asRecord(root.format);
  return {
    streams,
    format: {
      formatName: asString(formatRecord?.format_name),
      durationSeconds: asNumber(formatRecord?.duration),
      sizeBytes: asNumber(formatRecord?.size),
      tags: parseTags(formatRecord?.tags),
    },
  };
}

/** Parse an FFmpeg rational such as `"30/1"`; plain numbers are accepted too. */
export function parseFps(value: string | undefined | null): number | undefined {
  if (!value) return undefined;
  const trimmed = value.trim();
  if (trimmed === "") return undefined;
  const parts = trimmed.split("/");
  if (parts.length > 2) return undefined;
  const numerator = Number(parts[0]);
  const denominator = parts.length === 2 ? Number(parts[1]) : 1;
  if (!Number.isFinite(numerator) || !Number.isFinite(denominator)) return undefined;
  if (numerator <= 0 || denominator <= 0) return undefined;
  const fps = numerator / denominator;
  return Number.isFinite(fps) && fps > 0 ? fps : undefined;
}

const ALPHA_PIXEL_PREFIXES: readonly string[] = [
  "yuva",
  "rgba",
  "bgra",
  "argb",
  "abgr",
  "gbrap",
  "ya8",
  "ya16",
  "ayuv",
  "vuya",
  "baye",
];

/** True when the decoded pixel format carries an alpha channel. */
export function pixelFormatHasAlpha(pixelFormat: string | undefined | null): boolean {
  if (!pixelFormat) return false;
  const normalized = pixelFormat.trim().toLowerCase();
  if (normalized === "") return false;
  if (normalized.includes("alpha")) return true;
  return ALPHA_PIXEL_PREFIXES.some((prefix) => normalized.startsWith(prefix));
}

const MP4_CONTAINER_TOKENS = new Set(["mp4", "mov"]);
const MP4_VIDEO_CODECS = new Set(["h264", "hevc", "av1", "vp9", "vp8", "mpeg4"]);
const WEBM_CONTAINER_TOKENS = new Set(["webm", "matroska"]);
const WEBM_VIDEO_CODECS = new Set(["vp8", "vp9", "av1"]);

function containerTokens(formatName: string | undefined): string[] {
  if (!formatName) return [];
  return formatName
    .toLowerCase()
    .split(",")
    .map((token) => token.trim())
    .filter((token) => token.length > 0);
}

function assertDeclaredContainer(
  declaredFormat: SourceFormat,
  result: ProbeResult,
  codec: string,
): void {
  const tokens = containerTokens(result.format.formatName);
  const details = {
    declared: declaredFormat,
    container: result.format.formatName ?? null,
    codec: codec || null,
  };
  const unsupported = (message: string): never => {
    throw new UnsupportedFormatError(message, { details });
  };

  switch (declaredFormat) {
    case "mp4":
      if (!tokens.some((token) => MP4_CONTAINER_TOKENS.has(token))) {
        unsupported("The file is not an MP4 container");
      }
      if (!MP4_VIDEO_CODECS.has(codec)) {
        unsupported(`The MP4 video codec ${codec || "(unknown)"} is not supported`);
      }
      return;
    case "webm":
      if (!tokens.some((token) => WEBM_CONTAINER_TOKENS.has(token))) {
        unsupported("The file is not a WebM container");
      }
      if (!WEBM_VIDEO_CODECS.has(codec)) {
        unsupported(`The WebM video codec ${codec || "(unknown)"} is not supported`);
      }
      return;
    case "gif":
      if (!tokens.includes("gif") || codec !== "gif") {
        unsupported("The file is not an animated GIF");
      }
      return;
    case "apng":
      if (!tokens.some((token) => token === "apng" || token === "png" || token === "png_pipe") || codec !== "apng") {
        unsupported("The file is not an animated PNG");
      }
      return;
    default: {
      const exhaustive: never = declaredFormat;
      void exhaustive;
      unsupported("The declared format is not supported");
    }
  }
}

/**
 * Turn raw probe data into the facts the conversion pipeline needs, rejecting
 * anything that does not match the declared source format.
 */
export function summarizeProbe(result: ProbeResult, declaredFormat: SourceFormat): SourceSummary {
  const videoStreams = result.streams.filter((stream) => stream.codecType?.toLowerCase() === "video");
  const stream = videoStreams.find((candidate) => !candidate.attachedPic);
  if (!stream) {
    throw new UnsupportedFormatError("The source does not contain a playable video stream", {
      details: { declared: declaredFormat },
    });
  }

  const streamIndex = stream.index ?? result.streams.indexOf(stream);
  if (!Number.isInteger(streamIndex) || streamIndex < 0) {
    throw new UnsupportedFormatError("The source video stream has no usable index", {
      details: { declared: declaredFormat },
    });
  }

  const codec = (stream.codecName ?? "").toLowerCase();
  assertDeclaredContainer(declaredFormat, result, codec);

  const fps = parseFps(stream.avgFrameRate) ?? parseFps(stream.rFrameRate);
  const frameCount = stream.nbReadPackets ?? stream.nbFrames;
  if (frameCount !== undefined && frameCount < 2) {
    throw new NotAnimatedError("The source contains only a single frame, so there is nothing to animate", {
      details: { frameCount },
    });
  }

  let durationSeconds = result.format.durationSeconds;
  if ((durationSeconds === undefined || !(durationSeconds > 0)) && stream.durationSeconds !== undefined) {
    durationSeconds = stream.durationSeconds > 0 ? stream.durationSeconds : undefined;
  }
  if ((durationSeconds === undefined || !(durationSeconds > 0)) && frameCount !== undefined && fps !== undefined) {
    durationSeconds = frameCount / fps;
  }
  if (durationSeconds === undefined || !Number.isFinite(durationSeconds) || durationSeconds <= 0) {
    throw new UnsupportedFormatError("Could not determine how long the source animation is", {
      details: { declared: declaredFormat, frameCount: frameCount ?? null, fps: fps ?? null },
    });
  }

  const explicitAlpha = stream.tags.alpha_mode === "1";
  const isVideoContainer = declaredFormat === "mp4" || declaredFormat === "webm";
  // GIF/APNG always decode to alpha-capable pixel formats, and a fully opaque
  // source makes the WebP encoder drop the alpha channel. Requiring alpha for
  // every GIF/APNG would therefore reject ordinary opaque GIFs. For video
  // containers an alpha pixel format or `alpha_mode=1` is a real alpha signal.
  const alphaRequired = explicitAlpha || (isVideoContainer && pixelFormatHasAlpha(stream.pixelFormat));
  const encodeWithAlpha = alphaRequired || declaredFormat === "gif" || declaredFormat === "apng";

  return {
    format: declaredFormat,
    containerFormat: result.format.formatName ?? "unknown",
    streamIndex,
    codec,
    width: stream.width,
    height: stream.height,
    pixelFormat: stream.pixelFormat,
    fps,
    durationSeconds,
    frameCount,
    explicitAlpha,
    alphaRequired,
    encodeWithAlpha,
    hasAudio: result.streams.some((candidate) => candidate.codecType?.toLowerCase() === "audio"),
  };
}

export function buildFfprobeArgs(filePath: string): string[] {
  return [
    "-v",
    "error",
    "-print_format",
    "json",
    "-show_format",
    "-show_streams",
    "-count_packets",
    "-protocol_whitelist",
    "file",
    "-i",
    filePath,
  ];
}

export interface ProbeSourceMediaOptions {
  ffprobePath: string;
  filePath: string;
  format: SourceFormat;
  timeoutMs?: number;
  signal?: AbortSignal;
}

export async function probeSourceMedia(options: ProbeSourceMediaOptions): Promise<SourceSummary> {
  const timeoutMs = Math.max(1, options.timeoutMs ?? DEFAULT_PROBE_TIMEOUT_MS);

  let result;
  try {
    result = await runFfprobe(options.ffprobePath, buildFfprobeArgs(options.filePath), {
      timeoutMs,
      signal: options.signal,
    });
  } catch (error) {
    if (error instanceof WorkerError) throw error;
    throw new ConversionFailedError("The media probe could not be started", { cause: error });
  }

  if (result.aborted) {
    throw new ConversionFailedError("The media probe was aborted", { retryable: true });
  }
  if (result.timedOut) {
    throw new ConversionTimeoutError("Timed out while inspecting the source media", {
      details: { stage: "probe", timeoutMs },
    });
  }
  if (result.exitCode !== 0) {
    throw mapFfmpegFailure(result.stderr, { stage: "probe", exitCode: result.exitCode });
  }
  if (result.stdoutTruncated) {
    throw new UnsupportedFormatError("The source media produced too much metadata to inspect");
  }

  return summarizeProbe(parseProbeJson(result.stdout), options.format);
}
