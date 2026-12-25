import { spawn } from "node:child_process";

export interface ProcessOptions {
  timeoutMs: number;
  signal?: AbortSignal;
  maxStdoutBytes?: number;
  maxStderrBytes?: number;
  cwd?: string;
  env?: NodeJS.ProcessEnv;
}

export interface ProcessResult {
  exitCode: number | null;
  signal: NodeJS.Signals | null;
  stdout: string;
  stderr: string;
  timedOut: boolean;
  aborted: boolean;
  stdoutTruncated: boolean;
  stderrTruncated: boolean;
  durationMs: number;
}

const DEFAULT_MAX_STDOUT_BYTES = 8 * 1024 * 1024;
const DEFAULT_MAX_STDERR_BYTES = 16 * 1024;

/** Collects at most `limit` bytes, either from the head or the tail of a stream. */
class ByteCollector {
  private chunks: Buffer[] = [];
  private length = 0;
  private truncated = false;

  constructor(
    private readonly limit: number,
    private readonly keepTail: boolean,
  ) {}

  push(chunk: Buffer): void {
    if (chunk.length === 0) return;
    if (this.limit <= 0) {
      this.truncated = true;
      return;
    }
    if (!this.keepTail) {
      if (this.length >= this.limit) {
        this.truncated = true;
        return;
      }
      const room = this.limit - this.length;
      if (chunk.length > room) {
        this.chunks.push(chunk.subarray(0, room));
        this.length = this.limit;
        this.truncated = true;
      } else {
        this.chunks.push(chunk);
        this.length += chunk.length;
      }
      return;
    }

    if (chunk.length >= this.limit) {
      if (this.length > 0 || chunk.length > this.limit) this.truncated = true;
      this.chunks = [chunk.subarray(chunk.length - this.limit)];
      this.length = this.limit;
      return;
    }
    this.chunks.push(chunk);
    this.length += chunk.length;
    while (this.length > this.limit) {
      const overflow = this.length - this.limit;
      const first = this.chunks[0];
      if (first === undefined) break;
      if (first.length <= overflow) {
        this.chunks.shift();
        this.length -= first.length;
      } else {
        this.chunks[0] = first.subarray(overflow);
        this.length -= overflow;
      }
      this.truncated = true;
    }
  }

  wasTruncated(): boolean {
    return this.truncated;
  }

  toString(): string {
    return Buffer.concat(this.chunks).toString("utf8");
  }
}

/**
 * Run a binary directly (never through a shell) with a hard timeout, optional
 * abort signal and bounded output buffers. No stdin is attached, so a child
 * can never block waiting for interactive input.
 */
export function runProcess(
  binaryPath: string,
  args: readonly string[],
  options: ProcessOptions,
): Promise<ProcessResult> {
  const timeoutMs = Math.max(1, Math.floor(options.timeoutMs));
  const maxStdoutBytes = options.maxStdoutBytes ?? DEFAULT_MAX_STDOUT_BYTES;
  const maxStderrBytes = options.maxStderrBytes ?? DEFAULT_MAX_STDERR_BYTES;
  const startedAt = Date.now();

  if (options.signal?.aborted) {
    return Promise.resolve({
      exitCode: null,
      signal: null,
      stdout: "",
      stderr: "",
      timedOut: false,
      aborted: true,
      stdoutTruncated: false,
      stderrTruncated: false,
      durationMs: 0,
    });
  }

  return new Promise<ProcessResult>((resolve, reject) => {
    let settled = false;
    let timedOut = false;
    let aborted = false;
    const stdout = new ByteCollector(maxStdoutBytes, false);
    const stderr = new ByteCollector(maxStderrBytes, true);

    const child = spawn(binaryPath, [...args], {
      shell: false,
      windowsHide: true,
      stdio: ["ignore", "pipe", "pipe"],
      cwd: options.cwd,
      env: options.env,
    });

    const kill = (): void => {
      // SIGKILL cannot be caught; on Windows Node maps it to TerminateProcess.
      try {
        child.kill("SIGKILL");
      } catch {
        // The process already exited.
      }
    };

    const onAbort = (): void => {
      aborted = true;
      kill();
    };

    const cleanup = (): void => {
      clearTimeout(timer);
      options.signal?.removeEventListener("abort", onAbort);
    };

    const timer = setTimeout(() => {
      timedOut = true;
      kill();
    }, timeoutMs);

    options.signal?.addEventListener("abort", onAbort, { once: true });

    // If the child had not spawned yet when kill() was requested, kill it now.
    child.once("spawn", () => {
      if (aborted || timedOut) kill();
    });

    child.stdout?.on("data", (chunk: Buffer) => stdout.push(chunk));
    child.stderr?.on("data", (chunk: Buffer) => stderr.push(chunk));

    child.once("error", (error) => {
      if (settled) return;
      settled = true;
      cleanup();
      reject(error);
    });

    child.once("close", (code, signal) => {
      if (settled) return;
      settled = true;
      cleanup();
      resolve({
        exitCode: code,
        signal,
        stdout: stdout.toString(),
        stderr: stderr.toString(),
        timedOut,
        aborted,
        stdoutTruncated: stdout.wasTruncated(),
        stderrTruncated: stderr.wasTruncated(),
        durationMs: Date.now() - startedAt,
      });
    });
  });
}

export function runFfprobe(
  ffprobePath: string,
  args: readonly string[],
  options: ProcessOptions,
): Promise<ProcessResult> {
  return runProcess(ffprobePath, args, {
    maxStdoutBytes: 8 * 1024 * 1024,
    maxStderrBytes: 16 * 1024,
    ...options,
  });
}

export function runFfmpeg(
  ffmpegPath: string,
  args: readonly string[],
  options: ProcessOptions,
): Promise<ProcessResult> {
  return runProcess(ffmpegPath, args, {
    maxStdoutBytes: 256 * 1024,
    maxStderrBytes: 16 * 1024,
    ...options,
  });
}
