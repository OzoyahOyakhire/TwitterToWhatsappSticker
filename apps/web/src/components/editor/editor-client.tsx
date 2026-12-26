"use client";

import { useCallback, useEffect, useState, useSyncExternalStore } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  ArrowRight,
  Check,
  Download,
  Loader2,
  RefreshCw,
  Share2,
  Sparkles,
} from "lucide-react";
import { STICKER_SPEC, type JobResponse } from "@whatsapp-sticker/shared/media";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";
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

  const backLink = (
    <Link
      href="/"
      className="inline-flex items-center gap-1.5 rounded-full px-2 py-1 text-sm font-bold text-ink-soft transition-colors hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
    >
      <ArrowLeft className="size-4" aria-hidden="true" /> New sticker
    </Link>
  );

  // ---- Missing / load failure ---------------------------------------------------
  if (missing) {
    return (
      <div className="space-y-6">
        {backLink}
        <Card>
          <CardHeader>
            <div className="mb-2 flex size-12 items-center justify-center rounded-2xl border-2 border-ink bg-sun shadow-pop-sm">
              <AlertTriangle className="size-5" aria-hidden="true" />
            </div>
            <CardTitle>We couldn&apos;t find that conversion</CardTitle>
            <CardDescription>
              The link may be wrong, or the job was cleaned up after expiring. Start a new sticker and we&apos;ll keep
              you posted here.
            </CardDescription>
          </CardHeader>
          <CardContent>
            <Button asChild variant="primary">
              <Link href="/">
                Make a new sticker <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  if (loadError && !job) {
    return (
      <div className="space-y-6">
        {backLink}
        <Card>
          <CardHeader>
            <div className="mb-2 flex size-12 items-center justify-center rounded-2xl border-2 border-ink bg-coral shadow-pop-sm">
              <AlertTriangle className="size-5" aria-hidden="true" />
            </div>
            <CardTitle>{loadError.title}</CardTitle>
            <CardDescription>{loadError.message}</CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            <Button
              type="button"
              variant="primary"
              onClick={() => {
                setLoadError(null);
                setRetryTick((tick) => tick + 1);
              }}
            >
              <RefreshCw aria-hidden="true" /> Try again
            </Button>
            <Button asChild variant="secondary">
              <Link href="/">Back to home</Link>
            </Button>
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
      <div className="space-y-6">
        {backLink}
        <Card className="shadow-pop-lg">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge variant="ink">{fromLink ? "Fetching link" : "Converting"}</Badge>
              <span className="inline-flex items-center gap-1.5 text-xs font-bold text-ink-soft">
                <Sparkles className="size-3.5" aria-hidden="true" />
                {STICKER_SPEC.width}×{STICKER_SPEC.height} · ≤ {formatBytes(STICKER_SPEC.maxBytes)}
              </span>
            </div>
            <CardTitle className="mt-2 text-2xl sm:text-3xl">
              {!conversion
                ? "Loading your conversion…"
                : fromLink && !hasSource
                  ? "Fetching your animation…"
                  : "Building your sticker…"}
            </CardTitle>
            <CardDescription>
              {conversion
                ? "This page updates by itself — keep the tab open while the worker does its thing."
                : "This only takes a second."}
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-6">
            <div className="space-y-2">
              <Progress value={null} label="Conversion in progress" />
              <p aria-live="polite" className="flex items-center gap-2 text-sm font-bold">
                <Loader2 className="size-4 animate-spin" aria-hidden="true" />
                {conversion ? PROCESS_MESSAGES[messageIndex] : "Checking on your job…"}
              </p>
            </div>

            <ol className="grid grid-cols-3 gap-2" aria-label="Conversion steps">
              {steps.map((step, index) => (
                <li
                  key={step.title}
                  className={cn(
                    "flex items-center gap-2 rounded-2xl border-2 border-ink px-2.5 py-2 text-xs leading-tight font-bold sm:px-3 sm:text-sm",
                    step.done
                      ? "bg-lime text-ink"
                      : step.active
                        ? "bg-ink text-cream"
                        : "bg-paper text-ink-soft",
                  )}
                >
                  <span
                    className={cn(
                      "flex size-6 shrink-0 items-center justify-center rounded-full border-2 border-ink text-[11px]",
                      step.done ? "bg-paper text-ink" : step.active ? "bg-lime text-ink" : "bg-cream text-ink-soft",
                    )}
                  >
                    {step.done ? (
                      <Check className="size-3.5" aria-hidden="true" />
                    ) : step.active ? (
                      <Loader2 className="size-3.5 animate-spin" aria-hidden="true" />
                    ) : (
                      index + 1
                    )}
                  </span>
                  <span>{step.title}</span>
                </li>
              ))}
            </ol>

            {conversion ? (
              <dl className="flex flex-wrap gap-2 text-xs font-bold text-ink-soft">
                <div className="inline-flex max-w-full items-center gap-1.5 rounded-full border-2 border-ink bg-cream px-3 py-1.5">
                  <dt className="sr-only">Source</dt>
                  <dd className="truncate">{label ?? (fromLink ? "Link" : "Your upload")}</dd>
                </div>
                {conversion.originalSize ? (
                  <div className="inline-flex items-center gap-1.5 rounded-full border-2 border-ink bg-cream px-3 py-1.5">
                    <dt className="sr-only">Original size</dt>
                    <dd>{formatBytes(conversion.originalSize)}</dd>
                  </div>
                ) : null}
                {conversion.duration ? (
                  <div className="inline-flex items-center gap-1.5 rounded-full border-2 border-ink bg-cream px-3 py-1.5">
                    <dt className="sr-only">Duration</dt>
                    <dd>{formatSeconds(conversion.duration)}</dd>
                  </div>
                ) : null}
              </dl>
            ) : null}

            {connectionNote ? (
              <p
                role="status"
                className="flex items-start gap-2 rounded-2xl border-2 border-ink bg-sun/50 px-4 py-3 text-sm font-bold"
              >
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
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
      <div className="space-y-6">
        {backLink}
        <Card>
          <CardHeader>
            <div className="mb-2 flex flex-wrap items-center justify-between gap-2">
              <span className="flex size-12 items-center justify-center rounded-2xl border-2 border-ink bg-coral shadow-pop-sm">
                <AlertTriangle className="size-5" aria-hidden="true" />
              </span>
              <Badge variant="coral">{code}</Badge>
            </div>
            <CardTitle>{info.title}</CardTitle>
            <CardDescription>{info.message}</CardDescription>
          </CardHeader>
          <CardContent className="space-y-5">
            {conversion.sourceUrl ? (
              <p className="rounded-2xl border-2 border-dashed border-ink bg-cream px-4 py-3 text-sm leading-relaxed text-ink-soft">
                Link tip: posts that are private, region-locked or from unsupported sites can&apos;t be fetched, and the
                third-party downloader can change without notice. Downloading the clip and uploading the file avoids
                all of that.
              </p>
            ) : null}
            <div className="flex flex-wrap gap-3">
              <Button asChild variant="primary">
                <Link href="/">
                  <RefreshCw aria-hidden="true" /> Try another clip
                </Link>
              </Button>
              <Button asChild variant="secondary">
                <Link href="/#how-it-works">See what fits</Link>
              </Button>
            </div>
            <p className="font-mono text-[11px] tracking-wide text-ink-soft/75">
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
      <div className="space-y-6">
        {backLink}
        <Card className="overflow-hidden shadow-pop-lg">
          <CardHeader>
            <div className="flex flex-wrap items-center justify-between gap-2">
              <Badge variant="lime">
                <Check aria-hidden="true" /> Sticker ready
              </Badge>
              <span className="text-xs font-bold text-ink-soft">Sticker ID {sticker.id.slice(0, 8)}…</span>
            </div>
            <CardTitle className="mt-2 text-2xl sm:text-3xl">Looking good.</CardTitle>
            <CardDescription>
              That&apos;s your animated WebP. Next: hand it to WhatsApp from your phone, or download it.
            </CardDescription>
          </CardHeader>
          <CardContent className="space-y-7">
            <div className="grid items-center gap-6 sm:grid-cols-[auto_minmax(0,1fr)]">
              <div
                className="mx-auto flex size-56 items-center justify-center rounded-3xl border-2 border-ink shadow-pop sm:mx-0 sm:size-60"
                style={{
                  backgroundImage: "repeating-conic-gradient(#e8e3d2 0% 25%, #fffdf5 0% 50%)",
                  backgroundSize: "24px 24px",
                }}
              >
                {/* Animated WebP preview from a short-lived signed URL. */}
                <img
                  src={sticker.url}
                  alt="Animated preview of your sticker"
                  width={512}
                  height={512}
                  className="size-44 rounded-2xl object-contain drop-shadow-[5px_5px_0_rgba(13,27,18,0.85)] sm:size-48"
                />
              </div>

              <div className="space-y-4">
                <dl className="grid grid-cols-3 gap-2.5">
                  <div className="rounded-2xl border-2 border-ink bg-cream px-3 py-2.5">
                    <dt className="text-[11px] font-extrabold tracking-wide text-ink-soft uppercase">Size</dt>
                    <dd className="mt-0.5 text-lg font-black">{formatBytes(sticker.size)}</dd>
                  </div>
                  <div className="rounded-2xl border-2 border-ink bg-cream px-3 py-2.5">
                    <dt className="text-[11px] font-extrabold tracking-wide text-ink-soft uppercase">Length</dt>
                    <dd className="mt-0.5 text-lg font-black">{formatSeconds(sticker.durationSeconds)}</dd>
                  </div>
                  <div className="rounded-2xl border-2 border-ink bg-cream px-3 py-2.5">
                    <dt className="text-[11px] font-extrabold tracking-wide text-ink-soft uppercase">Canvas</dt>
                    <dd className="mt-0.5 text-lg font-black">
                      {STICKER_SPEC.width}×{STICKER_SPEC.height}
                    </dd>
                  </div>
                </dl>

                <div className="space-y-1.5">
                  <div className="flex items-center justify-between text-xs font-bold text-ink-soft">
                    <span>Size vs. the 500 KB limit</span>
                    <span>{sizePercent}% used</span>
                  </div>
                  <Progress value={sizePercent} label="Sticker size relative to the 500 KB limit" />
                </div>

                <p className="text-sm leading-relaxed text-ink-soft">
                  Source: <strong className="font-bold text-ink">{label ?? conversion.sourcePlatform ?? "Upload"}</strong>
                  {conversion.originalSize ? ` · ${formatBytes(conversion.originalSize)} uploaded` : ""}. Animated
                  WebP, loops forever, no audio.
                </p>
              </div>
            </div>

            <div className="flex flex-wrap items-center gap-3">
              <Button asChild size="lg" variant="primary">
                <Link href={`/export/${sticker.id}`}>
                  <Share2 aria-hidden="true" /> Continue to share
                  <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
              <Button asChild size="lg" variant="secondary">
                <a href={stickerDownloadUrl(sticker.id)} download={`whatsapp-sticker-${sticker.id.slice(0, 8)}.webp`}>
                  <Download aria-hidden="true" /> Download .webp
                </a>
              </Button>
              <Button asChild variant="secondary">
                <Link href="/">Make another</Link>
              </Button>
            </div>
            <p className="text-xs leading-relaxed text-ink-soft">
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
    <div className="space-y-6">
      {backLink}
      <Card>
        <CardHeader>
          <CardTitle>Unexpected response</CardTitle>
          <CardDescription>We got an answer we didn&apos;t recognise. Refresh the page or start again.</CardDescription>
        </CardHeader>
        <CardContent>
          <Button
            type="button"
            variant="primary"
            onClick={() => {
              setJob(null);
              setRetryTick((tick) => tick + 1);
            }}
          >
            <RefreshCw aria-hidden="true" /> Refresh
          </Button>
        </CardContent>
      </Card>
    </div>
  );
}
