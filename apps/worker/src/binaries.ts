import { accessSync, constants as fsConstants, statSync } from "node:fs";
import ffmpegStatic from "ffmpeg-static";
import ffprobeStatic from "ffprobe-static";

/** Thrown when the worker cannot locate a usable FFmpeg/FFprobe binary. */
export class MissingBinaryError extends Error {
  constructor(message: string) {
    super(message);
    this.name = "MissingBinaryError";
  }
}

export interface FfmpegBinaries {
  ffmpegPath: string;
  ffprobePath: string;
}

export type BinaryEnv = Record<string, string | undefined>;

function resolveCandidate(
  explicit: string | undefined,
  bundled: string | null | undefined,
  envName: string,
  label: string,
): string {
  const candidate = explicit?.trim() || bundled?.trim();
  if (!candidate) {
    throw new MissingBinaryError(
      `No ${label} binary is available. Set ${envName} or install the bundled static package.`,
    );
  }
  try {
    const info = statSync(candidate);
    if (!info.isFile()) throw new Error("path is not a regular file");
    // X_OK is not meaningful for executables on Windows; F_OK is the best we can do.
    accessSync(candidate, process.platform === "win32" ? fsConstants.F_OK : fsConstants.X_OK);
  } catch (error) {
    const reason = error instanceof Error ? error.message : String(error);
    throw new MissingBinaryError(`${label} binary at ${JSON.stringify(candidate)} is not usable: ${reason}`);
  }
  return candidate;
}

/**
 * Resolve FFmpeg and FFprobe paths. `FFMPEG_PATH` / `FFPROBE_PATH` override the
 * binaries bundled by `ffmpeg-static` / `ffprobe-static` (production images may
 * ship a system FFmpeg instead).
 */
export function resolveFfmpegBinaries(env: BinaryEnv = process.env): FfmpegBinaries {
  return {
    ffmpegPath: resolveCandidate(env.FFMPEG_PATH, ffmpegStatic, "FFMPEG_PATH", "FFmpeg"),
    ffprobePath: resolveCandidate(env.FFPROBE_PATH, ffprobeStatic?.path, "FFPROBE_PATH", "FFprobe"),
  };
}

let cachedForProcessEnv: FfmpegBinaries | null = null;

/** Cached variant for the real process environment; custom envs are always re-validated. */
export function getFfmpegBinaries(env: BinaryEnv = process.env): FfmpegBinaries {
  if (env === process.env) {
    cachedForProcessEnv ??= resolveFfmpegBinaries(env);
    return cachedForProcessEnv;
  }
  return resolveFfmpegBinaries(env);
}
