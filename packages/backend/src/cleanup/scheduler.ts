import { runCleanup, type CleanupOptions, type CleanupRunSummary } from "./cleanup";

export interface CleanupSchedulerOptions extends Omit<CleanupOptions, "now"> {
  /** Delay between passes, e.g. `retention.cleanupIntervalMinutes * 60_000`. */
  intervalMs: number;
  runImmediately?: boolean;
}

export interface CleanupScheduler {
  /** Trigger a pass now (coalesces with an in-flight pass). */
  runNow(): Promise<CleanupRunSummary>;
  /** Stop scheduling and wait for an in-flight pass to finish. */
  stop(): Promise<void>;
}

function errorMessage(error: unknown): string {
  return error instanceof Error ? error.message : String(error);
}

/**
 * Periodically runs `runCleanup` inside a long-lived process (the worker
 * container). Passes never overlap: the next one is scheduled only after the
 * previous finished or failed.
 */
export function startCleanupScheduler(options: CleanupSchedulerOptions): CleanupScheduler {
  const { intervalMs, runImmediately = true, ...cleanupOptions } = options;
  const interval = Math.max(1_000, Math.floor(intervalMs));
  const log =
    cleanupOptions.logger ??
    ((entry: Record<string, unknown>) => {
      console.log(JSON.stringify({ component: "cleanup", ...entry }));
    });

  let stopped = false;
  let timer: NodeJS.Timeout | null = null;
  let current: Promise<CleanupRunSummary> | null = null;

  const runNow = (): Promise<CleanupRunSummary> => {
    if (current) return current;
    const pass = runCleanup({ ...cleanupOptions, logger: log })
      .then((summary) => {
        log({ level: "info", event: "cleanup_run", ...summary });
        return summary;
      })
      .finally(() => {
        current = null;
      });
    current = pass;
    return pass;
  };

  const scheduleNext = (): void => {
    if (stopped) return;
    timer = setTimeout(() => {
      void tick();
    }, interval);
    // The scheduler alone must not keep the process alive; the BullMQ workers do.
    timer.unref?.();
  };

  const tick = async (): Promise<void> => {
    if (stopped) return;
    try {
      await runNow();
    } catch (error) {
      log({ level: "error", event: "cleanup_run_failed", message: errorMessage(error) });
    }
    scheduleNext();
  };

  if (runImmediately) {
    void tick();
  } else {
    scheduleNext();
  }

  return {
    runNow,
    stop: async () => {
      stopped = true;
      if (timer) {
        clearTimeout(timer);
        timer = null;
      }
      if (current) {
        try {
          await current;
        } catch {
          // Already logged by runNow's logger.
        }
      }
    },
  };
}
