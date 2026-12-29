"use client";

import { useCallback, useEffect, useState, useSyncExternalStore, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Download,
  Loader2,
  RefreshCw,
} from "lucide-react";
import { STICKER_SPEC, type JobResponse } from "@whatsapp-sticker/shared/media";
import { ActionChip } from "@/components/ui/action-chip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
import { PreviewImage } from "@/components/ui/preview-image";
import { SpecStats } from "@/components/ui/spec-stats";
import { ApiClientError, getJob, stickerDownloadUrl } from "@/lib/client/api";
import { formatBytes, formatSeconds, friendlyJobError } from "@/lib/client/format";
import {
  getJobLabelSnapshot,
  getOwnedSticker,
  rememberSticker,
  subscribeJobLabel,
} from "@/lib/client/sticker-store";
import { cn } from "@/lib/utils";

const PROCESS_MESSAGES = [
  "Reading the frames…",
  "Squaring it to 512×512…",
  "Trimming to the good part…",
  "Squeezing it under 500 KB…",
  "Checking the animation…",
] as const;

const POLL_INTERVAL_MS = 1500;

function isActiveStatus(status: string | undefined): boolean {
  return status === "pending" || status === "queued" || status === "processing";
}

function ModuleBar({ right, children }: { right?: string; children: ReactNode }) {
  return (
    <div className="flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
      <span className="label-mono inline-flex items-center gap-2 text-[10.5px] font-bold text-ink">
        <span aria-hidden="true" className="size-2 shrink-0 bg-orange" />
        {children}
      </span>
      {right ? <span className="label-mono text-[10px] text-ink-mute">{right}</span> : null}
    </div>
  );
}

function BackLink() {
  return (
    <Link
      href="/"
      className="label-mono -ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 text-[10.5px] font-bold text-ink-soft transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-ink focus-visible:outline-none"
    >
      <ArrowLeft className="size-4" aria-hidden="true" /> New sticker
    </Link>
  );
}

export function EditorClient({ conversionId }: { conversionId: string }) {
  const [job, setJob] = useState<JobResponse | null>(null);
  const [missing, setMissing] = useState(false);
  const [loadError, setLoadError] = useState<{ title: string; message: string } | null>(null);
  const [connectionNote, setConnectionNote] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [messageIndex, setMessageIndex] = useState(0);

  // Display label saved by the composer (file name or link host). External
  // store keeps the server snapshot empty, so hydration stays consistent.
  const subscribeLabel = useCallback(
    (onStoreChange: () => void) => subscribeJobLabel(conversionId, onStoreChange),
    [conversionId],
  );
  const getLabel = useCallback(() => getJobLabelSnapshot(conversionId), [conversionId]);
  const label = useSyncExternalStore(subscribeLabel, getLabel, () => null);

  // Poll the job until it reaches a terminal status. Transient poll errors
  // (network blips, rate limiting) keep retrying instead of losing the view.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const controller = new AbortController();

    const schedule = (delayMs: number) => {
      if (cancelled) return;
      timer = setTimeout(() => void poll(), delayMs);
    };

    const poll = async () => {
      try {
        const next = await getJob(conversionId, { signal: controller.signal });
        if (cancelled) return;
        failures = 0;
        setConnectionNote(false);
        setLoadError(null);
        setMissing(false);
        setJob(next);
        const status = next.conversion.status;
        if (status === "completed" && next.sticker) {
          const owned = getOwnedSticker(next.sticker.id);
          if (owned) {
            rememberSticker({
              ...owned,
              size: next.sticker.size,
              durationSeconds: next.sticker.durationSeconds,
            });
          }
          return;
        }
        if (isActiveStatus(status)) schedule(POLL_INTERVAL_MS);
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiClientError) {
          if (error.code === "NOT_FOUND") {
            setJob(null);
            setMissing(true);
            return;
          }
          if (error.code === "INVALID_REQUEST") {
            setLoadError({
              title: "That conversion link doesn't look right",
              message: "Check the address, or start a new sticker.",
            });
            return;
          }
        }
        failures += 1;
        if (failures >= 2) setConnectionNote(true);
        const rateLimitedDelay =
          error instanceof ApiClientError && error.retryAfterSeconds
            ? Math.min(error.retryAfterSeconds, 20) * 1000
            : null;
        schedule(rateLimitedDelay ?? (failures >= 3 ? 5000 : 2000));
      }
    };

    void poll();
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [conversionId, retryTick]);

  const conversion = job?.conversion ?? null;
  const sticker = job?.sticker ?? null;
  const status = conversion?.status;
  const busy = !job || isActiveStatus(status);

  useEffect(() => {
    if (!busy) return;
    const interval = setInterval(() => {
      setMessageIndex((index) => (index + 1) % PROCESS_MESSAGES.length);
    }, 2400);
    return () => clearInterval(interval);
  }, [busy]);

  // ---- Missing / load failure ---------------------------------------------------
  if (missing) {
    return (
      <div className="space-y-4">
        <BackLink />
        <Card className="shadow-orange">
          <CardContent className="p-5 sm:p-7">
            <ModuleBar>Module 02 — Editor</ModuleBar>
            <span className="mt-5 grid size-12 place-items-center rounded-[0.85rem] border-[1.5px] border-ink bg-butter shadow-ink-xs">
              <AlertTriangle className="size-5" aria-hidden="true" />
            </span>
            <h1 className="title-poster mt-4 text-[2.1rem] text-balance sm:text-[2.7rem]">
              We couldn&apos;t find <span className="text-orange">that conversion.</span>
            </h1>
            <p className="mt-3 max-w-prose text-sm leading-relaxed text-ink-soft sm:text-[15px]">
              The link may be wrong, or the job was cleaned up after expiring. Start a new sticker and we&apos;ll keep
              you posted here.
            </p>
            <Button asChild size="lg" className="mt-5 w-full justify-between sm:w-auto sm:justify-start sm:gap-6">
              <Link href="/">
                Make a new sticker <ActionChip />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (loadError && !job) {
    return (
      <div className="space-y-4">
        <BackLink />
        <Card className="shadow-orange">
          <CardContent className="p-5 sm:p-7">
            <ModuleBar>Module 02 — Editor</ModuleBar>
            <span className="mt-5 grid size-12 place-items-center rounded-[0.85rem] border-[1.5px] border-ink bg-butter shadow-ink-xs">
              <AlertTriangle className="size-5" aria-hidden="true" />
            </span>
            <h1 className="title-poster mt-4 text-[2.1rem] text-balance sm:text-[2.7rem]">
              That link <span className="text-orange">looks off.</span>
            </h1>
            <p className="mt-3 max-w-prose text-sm leading-relaxed text-ink-soft sm:text-[15px]">
              {loadError.message}
            </p>
            <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
              <Button
                type="button"
                size="lg"
                className="w-full justify-between sm:w-auto sm:justify-start sm:gap-6"
                onClick={() => {
                  setLoadError(null);
                  setRetryTick((tick) => tick + 1);
                }}
              >
                Try again{" "}
                <ActionChip>
                  <RefreshCw />
                </ActionChip>
              </Button>
              <Button asChild size="lg" variant="secondary" className="w-full sm:w-auto">
                <Link href="/">Back to home</Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ---- Loading / in-progress -----------------------------------------------------
  if (busy) {
    const hasSource = Boolean(conversion?.originalMediaUrl || conversion?.originalSize);
    const fromLink = Boolean(conversion?.sourceUrl);
    const steps = [
      {
        title: fromLink ? "Fetch the animation" : "Receive the file",
        done: Boolean(conversion && hasSource),
        active: Boolean(conversion && !hasSource),
      },
      {
        title: "Convert to sticker",
        done: status === "completed",
        active: Boolean(hasSource && (status === "queued" || status === "processing")),
      },
      {
        title: "Ready to share",
        done: status === "completed",
        active: false,
      },
    ];

    return (
      <div className="space-y-4">
        <BackLink />
        <Card className="shadow-orange">
          <CardContent className="p-5 sm:p-7">
            <ModuleBar right={conversion ? `Job · ${conversion.id.slice(0, 8)}` : undefined}>
              Module 02 — Editor
            </ModuleBar>

            <h1 className="title-poster mt-4 text-[2.2rem] text-balance sm:text-[2.9rem]">
              {!conversion ? (
                <>
                  Loading your <span className="text-orange">conversion.</span>
                </>
              ) : fromLink && !hasSource ? (
                <>
                  Fetching your <span className="text-orange">animation.</span>
                </>
              ) : (
                <>
                  Cooking your <span className="text-orange">sticker.</span>
                </>
              )}
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-ink-soft sm:text-[15px]">
              {conversion
                ? "This page updates by itself — keep the tab open while the worker does its thing."
                : "This only takes a second."}
            </p>

            <div className="mt-5">
              <div className="label-mono flex items-center justify-between gap-2 text-[10px] font-bold text-ink-soft">
                <span>Conversion in progress</span>
                <span className="hidden min-[380px]:inline">
                  {STICKER_SPEC.width}×{STICKER_SPEC.height} · ≤ {formatBytes(STICKER_SPEC.maxBytes)}
                </span>
              </div>
              <Progress className="mt-2" value={null} label="Conversion in progress" />
              <p aria-live="polite" className="mt-3 flex items-center gap-2 text-sm font-bold text-ink">
                <Loader2 className="size-4 shrink-0 animate-spin text-orange" aria-hidden="true" />
                {conversion ? PROCESS_MESSAGES[messageIndex] : "Checking on your job…"}
              </p>
            </div>

            <ol className="mt-5 grid gap-2 sm:grid-cols-3" aria-label="Conversion steps">
              {steps.map((step, index) => (
                <li
                  key={step.title}
                  className={cn(
                    "flex items-center gap-2.5 rounded-[0.9rem] border-[1.5px] border-ink px-3 py-2.5 text-xs leading-tight font-bold sm:text-[13px]",
                    step.done ? "bg-sage-tint text-ink" : step.active ? "bg-ink text-paper" : "bg-paper text-ink-soft",
                  )}
                >
                  <span
                    className={cn(
                      "grid size-6 shrink-0 place-items-center rounded-[0.45rem] font-mono text-[10px] font-bold",
                      step.done ? "bg-sage text-ink" : step.active ? "bg-orange text-ink" : "bg-sand text-ink-soft",
                    )}
                  >
                    {step.done ? (
                      <Check className="size-3.5" aria-hidden="true" />
                    ) : step.active ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      `0${index + 1}`
                    )}
                  </span>
                  <span>{step.title}</span>
                </li>
              ))}
            </ol>

            {conversion ? (
              <dl className="label-mono mt-4 flex flex-wrap gap-2 text-[9.5px] font-bold text-ink-soft">
                <div className="inline-flex max-w-full items-center gap-1.5 rounded-full border border-ink/15 bg-cream px-2.5 py-1.5">
                  <dt className="text-ink-mute">Source</dt>
                  <dd className="truncate text-ink">{label ?? (fromLink ? "Link" : "Your upload")}</dd>
                </div>
                {conversion.originalSize ? (
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-ink/15 bg-cream px-2.5 py-1.5">
                    <dt className="text-ink-mute">Size</dt>
                    <dd className="text-ink">{formatBytes(conversion.originalSize)}</dd>
                  </div>
                ) : null}
                {conversion.duration ? (
                  <div className="inline-flex items-center gap-1.5 rounded-full border border-ink/15 bg-cream px-2.5 py-1.5">
                    <dt className="text-ink-mute">Length</dt>
                    <dd className="text-ink">{formatSeconds(conversion.duration)}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}

            {connectionNote ? (
              <p
                role="status"
                className="mt-4 flex items-start gap-2.5 rounded-[0.9rem] border border-ink/15 border-l-[3px] border-l-orange bg-butter/45 px-3.5 py-3 text-sm font-semibold text-ink"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0 text-orange" aria-hidden="true" />
                Connection hiccup — still trying. Your conversion keeps running on the server.
              </p>
            ) : null}
          </CardContent>
        </Card>
      </div>
    );
  }

  // ---- Failed / expired -----------------------------------------------------------
  if (conversion && (status === "failed" || status === "expired")) {
    const info =
      status === "expired" ? friendlyJobError("EXPIRED") : friendlyJobError(conversion.errorCode, conversion.errorMessage);
    const code = conversion.errorCode ?? status;
    return (
      <div className="space-y-4">
        <BackLink />
        <Card className="shadow-orange">
          <CardContent className="p-5 sm:p-7">
            <ModuleBar right={`Job · ${conversion.id.slice(0, 8)}`}>Module 02 — Editor</ModuleBar>
            <div className="mt-5 flex flex-wrap items-center justify-between gap-3">
              <span className="grid size-12 place-items-center rounded-[0.85rem] border-[1.5px] border-ink bg-peach shadow-ink-xs">
                <AlertTriangle className="size-5" aria-hidden="true" />
              </span>
              <Badge variant="orange">{code}</Badge>
            </div>
            <h1 className="title-poster mt-4 text-[2.1rem] text-balance sm:text-[2.7rem]">
              That clip didn&apos;t <span className="text-orange">make it.</span>
            </h1>
            <p className="mt-3 text-base font-bold text-ink">{info.title}</p>
            <p className="mt-1 text-sm leading-relaxed text-ink-soft sm:text-[15px]">{info.message}</p>

            {conversion.sourceUrl ? (
              <p className="mt-4 rounded-[0.9rem] border border-ink/15 border-l-[3px] border-l-orange bg-cream px-4 py-3 text-sm leading-relaxed text-ink-soft">
                Link tip: posts that are private, region-locked or from unsupported sites can&apos;t be fetched, and the
                third-party downloader can change without notice. Downloading the clip and uploading the file avoids
                all of that.
              </p>
            ) : null}

            <div className="mt-5 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap">
              <Button asChild size="lg" className="w-full justify-between sm:w-auto sm:justify-start sm:gap-6">
                <Link href="/">
                  Try another clip <ActionChip />
                </Link>
              </Button>
              <Button asChild size="lg" variant="secondary" className="w-full sm:w-auto">
                <Link href="/#how-it-works">See what fits</Link>
              </Button>
            </div>
            <p className="label-mono mt-4 text-[9.5px] leading-relaxed text-ink-mute">
              conversion {conversion.id} · {code}
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ---- Completed ---------------------------------------------------------------------
  if (conversion && status === "completed" && sticker) {
    const sizePercent = Math.min(100, Math.round((sticker.size / STICKER_SPEC.maxBytes) * 100));
    return (
      <div className="space-y-4">
        <BackLink />
        <Card className="shadow-orange">
          <CardContent className="p-5 sm:p-7">
            <ModuleBar right={`Sticker · ${sticker.id.slice(0, 8)}`}>Module 02 — Editor</ModuleBar>

            <h1 className="title-poster mt-4 text-[2.45rem] text-balance sm:text-[3.2rem]">
              Sticker <span className="text-orange">ready.</span>
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-ink-soft sm:text-[15px]">
              That&apos;s your animated WebP. Next: hand it to WhatsApp from your phone, or download it.
            </p>

            <div className="mt-6 grid gap-5 sm:grid-cols-[auto_minmax(0,1fr)] sm:items-center sm:gap-6">
              <div className="bg-checker mx-auto flex size-52 items-center justify-center rounded-[1.15rem] border-[1.5px] border-ink shadow-ink-sm sm:mx-0 sm:size-56">
                {/* Animated WebP preview from a short-lived signed URL. */}
                <PreviewImage
                  src={sticker.url}
                  alt="Animated preview of your sticker"
                  className="size-40 rounded-xl object-contain drop-shadow-[4px_4px_0_rgba(22,23,19,0.85)] sm:size-44"
                />
              </div>

              <div className="min-w-0 space-y-4">
                <SpecStats size={sticker.size} durationSeconds={sticker.durationSeconds} />

                <div>
                  <div className="flex items-baseline justify-between gap-3 text-xs font-semibold text-ink-soft">
                    <span>Size vs. the 500 KB limit</span>
                    <span className="label-mono text-[10px] font-bold text-ink">{sizePercent}% used</span>
                  </div>
                  <Progress
                    className="mt-2"
                    value={sizePercent}
                    label="Sticker size relative to the 500 KB limit"
                  />
                </div>

                <dl className="grid grid-cols-2 gap-2">
                  <div className="flex flex-col justify-center rounded-[0.8rem] border border-ink/15 bg-cream px-3 py-2">
                    <dt className="label-mono text-[9px] font-bold text-ink-mute">Output</dt>
                    <dd className="mt-1 font-mono text-[11px] leading-none font-bold text-ink">sticker.webp</dd>
                  </div>
                  <div className="flex flex-col justify-center rounded-[0.8rem] border border-ink/15 bg-cream px-3 py-2">
                    <dt className="label-mono text-[9px] font-bold text-ink-mute">Your source</dt>
                    <dd className="mt-1 font-mono text-[10.5px] leading-snug font-bold text-ink">
                      Auto-deletes in 24 h
                    </dd>
                  </div>
                </dl>

                <p className="text-sm leading-relaxed text-ink-soft">
                  Source:{" "}
                  <strong className="font-bold text-ink">{label ?? conversion.sourcePlatform ?? "Upload"}</strong>
                  {conversion.originalSize ? ` · ${formatBytes(conversion.originalSize)} uploaded` : ""}. Animated
                  WebP, loops forever, no audio.
                </p>
              </div>
            </div>

            <div className="mt-6 flex flex-col gap-2.5 sm:flex-row sm:flex-wrap sm:items-center">
              <Button asChild size="lg" className="w-full justify-between sm:w-auto sm:justify-start sm:gap-6">
                <Link href={`/export/${sticker.id}`}>
                  Continue to share <ActionChip />
                </Link>
              </Button>
              <Button asChild size="lg" variant="secondary" className="w-full sm:w-auto">
                <a href={stickerDownloadUrl(sticker.id)} download={`whatsapp-sticker-${sticker.id.slice(0, 8)}.webp`}>
                  <Download aria-hidden="true" /> Download .webp
                </a>
              </Button>
            </div>
            <Link
              href="/"
              className="label-mono mt-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 -ml-2 text-[10.5px] font-bold text-ink-soft underline-offset-4 transition-colors hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-ink focus-visible:outline-none"
            >
              <ArrowLeft className="size-4" aria-hidden="true" /> Make another
            </Link>

            <p className="mt-2 border-t border-ink/10 pt-4 text-xs leading-relaxed text-ink-soft">
              Extracted links and uploads produce the same sticker file. The share page opens your phone&apos;s share
              sheet (or hands you the .webp to attach in WhatsApp). This sticker stays online until you delete it — the
              delete key is kept in this browser only.
            </p>
          </CardContent>
        </Card>
      </div>
    );
  }

  return (
    <div className="space-y-4">
      <BackLink />
      <Card className="shadow-orange">
        <CardContent className="p-5 sm:p-7">
          <ModuleBar>Module 02 — Editor</ModuleBar>
          <h1 className="title-poster mt-4 text-[2.1rem] sm:text-[2.7rem]">
            Something <span className="text-orange">looked off.</span>
          </h1>
          <p className="mt-3 text-sm leading-relaxed text-ink-soft sm:text-[15px]">
            We got an answer we didn&apos;t recognise. Refresh the page or start again.
          </p>
          <Button
            type="button"
            size="lg"
            className="mt-5 w-full justify-between sm:w-auto sm:justify-start sm:gap-6"
            onClick={() => {
              setJob(null);
              setRetryTick((tick) => tick + 1);
            }}
          >
            Refresh{" "}
            <ActionChip>
              <RefreshCw />
            </ActionChip>
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
