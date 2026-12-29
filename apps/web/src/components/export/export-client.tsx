"use client";

import { useEffect, useRef, useState, type MouseEvent, type ReactNode } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowLeft,
  Check,
  Download,
  ExternalLink,
  Loader2,
  RefreshCw,
  Share2,
  Smartphone,
  Trash2,
} from "lucide-react";
import { STICKER_SPEC, type StickerResponse } from "@whatsapp-sticker/shared/media";
import { PageCanvas } from "@/components/canvas";
import { ActionChip } from "@/components/ui/action-chip";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { PreviewImage } from "@/components/ui/preview-image";
import { SpecStats } from "@/components/ui/spec-stats";
import { ApiClientError, deleteSticker, getSticker, stickerDownloadUrl } from "@/lib/client/api";
import { formatBytes, formatSeconds, formatShortDate } from "@/lib/client/format";
import { forgetSticker, getOwnedSticker, rememberSticker } from "@/lib/client/sticker-store";
import { cn } from "@/lib/utils";

/** Opens WhatsApp with a short prepared message; the user still picks the chat and attaches the file. */
const WHATSAPP_SHARE_URL = `https://wa.me/?text=${encodeURIComponent("Made with Sticker Studio")}`;

const KICKER = "label-mono flex items-center gap-2 text-[11px] font-bold text-ink-soft sm:text-xs";

type LoadState = "loading" | "ready" | "missing" | "error";
type ShareState = "idle" | "sharing" | "shared" | "error";
type DeleteState = "idle" | "confirm" | "deleting" | "deleted";

function canShareFile(file: File): boolean {
  if (typeof navigator === "undefined") return false;
  if (typeof navigator.share !== "function" || typeof navigator.canShare !== "function") return false;
  try {
    return navigator.canShare({ files: [file] });
  } catch {
    return false;
  }
}

function ModuleBar({ children }: { children: ReactNode }) {
  return (
    <span className="label-mono inline-flex items-center gap-2 text-[10.5px] font-bold text-ink">
      <span aria-hidden="true" className="size-2 shrink-0 bg-orange" />
      {children}
    </span>
  );
}

function ExportShell({ children, narrow = false }: { children: ReactNode; narrow?: boolean }) {
  return (
    <PageCanvas>
      <div className={cn("mx-auto w-full px-4 py-8 sm:px-6 sm:py-14", narrow ? "max-w-xl" : "max-w-5xl")}>
        {children}
      </div>
    </PageCanvas>
  );
}

export function ExportClient({ stickerId }: { stickerId: string }) {
  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<{ title: string; message: string } | null>(null);
  const [sticker, setSticker] = useState<StickerResponse | null>(null);
  const [previewUrl, setPreviewUrl] = useState<string | null>(null);
  const [canShare, setCanShare] = useState<boolean | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const [shareState, setShareState] = useState<ShareState>("idle");
  const [shareMessage, setShareMessage] = useState<string | null>(null);

  const [hasToken, setHasToken] = useState(false);
  const [deleteState, setDeleteState] = useState<DeleteState>("idle");
  const [deleteError, setDeleteError] = useState<string | null>(null);

  /** The WebP wrapped as a File, preloaded so the share click stays inside the user gesture. */
  const fileRef = useRef<File | null>(null);

  // Load metadata, then fetch the bytes same-origin and wrap them in a File.
  useEffect(() => {
    const controller = new AbortController();
    let createdObjectUrl: string | null = null;

    const load = async () => {
      try {
        const data = await getSticker(stickerId, { signal: controller.signal });

        let response: Response;
        try {
          response = await fetch(stickerDownloadUrl(stickerId), { cache: "no-store", signal: controller.signal });
        } catch {
          if (controller.signal.aborted) return;
          throw new ApiClientError("NETWORK_ERROR", "Couldn't download the sticker file. Check your connection and try again.");
        }
        if (controller.signal.aborted) return;
        if (response.status === 404) {
          setLoadState("missing");
          return;
        }
        if (!response.ok) {
          throw new ApiClientError("NETWORK_ERROR", "The sticker file couldn't be loaded right now. Please try again.");
        }

        const blob = await response.blob();
        if (controller.signal.aborted) return;
        const file = new File([blob], `whatsapp-sticker-${stickerId.slice(0, 8)}.webp`, { type: "image/webp" });
        fileRef.current = file;
        createdObjectUrl = URL.createObjectURL(file);
        setPreviewUrl(createdObjectUrl);
        setSticker(data);
        setCanShare(canShareFile(file));

        const owned = getOwnedSticker(stickerId);
        setHasToken(Boolean(owned?.deleteToken));
        if (owned) {
          rememberSticker({ ...owned, size: data.size, durationSeconds: data.durationSeconds });
        }
        setLoadState("ready");
      } catch (error) {
        if (controller.signal.aborted) return;
        if (error instanceof ApiClientError && (error.code === "NOT_FOUND" || error.code === "INVALID_REQUEST")) {
          setLoadState("missing");
          return;
        }
        setLoadError({
          title: "We couldn't load this sticker",
          message: error instanceof Error ? error.message : "Please try again in a moment.",
        });
        setLoadState("error");
      }
    };

    void load();
    return () => {
      controller.abort();
      if (createdObjectUrl) URL.revokeObjectURL(createdObjectUrl);
    };
  }, [stickerId, retryTick]);

  async function handleShare(event: MouseEvent<HTMLButtonElement>) {
    event.preventDefault();
    const file = fileRef.current;
    if (!file || shareState === "sharing") return;
    if (!canShareFile(file)) {
      setCanShare(false);
      return;
    }
    setShareState("sharing");
    setShareMessage(null);
    try {
      await navigator.share({ files: [file], title: "WhatsApp sticker" });
      setShareState("shared");
      setShareMessage(
        "Share sheet finished. If you picked WhatsApp, choose the chat (or status) and hit send — Sticker Studio can't send it for you.",
      );
    } catch (error) {
      if (error instanceof DOMException && error.name === "AbortError") {
        setShareState("idle");
        return;
      }
      setShareState("error");
      setShareMessage("Your browser wouldn't open the share sheet. Download the .webp and attach it in WhatsApp instead.");
    }
  }

  async function handleDelete() {
    const token = getOwnedSticker(stickerId)?.deleteToken;
    if (!token) {
      setHasToken(false);
      setDeleteState("idle");
      return;
    }
    setDeleteState("deleting");
    setDeleteError(null);
    try {
      await deleteSticker(stickerId, token);
      forgetSticker(stickerId);
      fileRef.current = null;
      setDeleteState("deleted");
    } catch (error) {
      if (error instanceof ApiClientError && error.code === "NOT_FOUND") {
        // Already gone on the server — treat as deleted.
        forgetSticker(stickerId);
        setDeleteState("deleted");
        return;
      }
      setDeleteState("confirm");
      setDeleteError(
        error instanceof ApiClientError && error.code === "FORBIDDEN"
          ? "This browser's delete key didn't match, so the sticker wasn't removed."
          : error instanceof Error
            ? error.message
            : "The sticker couldn't be deleted. Please try again.",
      );
    }
  }

  /** Reset every piece of state for a fresh load (called from an event handler). */
  function handleRetry() {
    fileRef.current = null;
    setLoadError(null);
    setLoadState("loading");
    setPreviewUrl(null);
    setShareState("idle");
    setShareMessage(null);
    setDeleteState("idle");
    setDeleteError(null);
    setRetryTick((tick) => tick + 1);
  }

  // ---- Loading ---------------------------------------------------------------------
  if (loadState === "loading") {
    return (
      <ExportShell>
        <div className="max-w-3xl">
          <p className={KICKER}>
            <span aria-hidden="true" className="size-2 shrink-0 bg-orange" />
            Module 03 — Export
          </p>
          <h1 className="title-poster mt-3 text-[2.6rem] text-balance sm:text-6xl">
            Send it to <span className="text-orange">WhatsApp.</span>
          </h1>
        </div>
        <Card className="mt-7 shadow-orange">
          <CardContent className="flex items-center gap-3 p-5 sm:p-6">
            <Loader2 className="size-5 shrink-0 animate-spin text-orange" aria-hidden="true" />
            <p className="text-sm font-bold sm:text-base">Fetching the sticker file and getting it ready to share…</p>
          </CardContent>
        </Card>
      </ExportShell>
    );
  }

  // ---- Missing / error ---------------------------------------------------------------
  if (loadState === "missing" || loadState === "error" || !sticker) {
    const missing = loadState === "missing";
    return (
      <ExportShell narrow>
        <Card className="shadow-orange">
          <CardContent className="p-5 sm:p-7">
            <ModuleBar>Module 03 — Export</ModuleBar>
            <span className="mt-5 grid size-12 place-items-center rounded-[0.85rem] border-[1.5px] border-ink bg-butter shadow-ink-xs">
              <AlertTriangle className="size-5" aria-hidden="true" />
            </span>
            <h1 className="title-poster mt-4 text-[2.1rem] text-balance sm:text-[2.7rem]">
              {missing ? (
                <>
                  This sticker isn&apos;t <span className="text-orange">here anymore.</span>
                </>
              ) : (
                <>
                  We couldn&apos;t load <span className="text-orange">this sticker.</span>
                </>
              )}
            </h1>
            <p className="mt-3 text-sm leading-relaxed text-ink-soft sm:text-[15px]">
              {missing
                ? "It may have been deleted by its creator, or the link is wrong. Stickers live only until they're removed."
                : (loadError?.message ?? "Please try again in a moment.")}
            </p>
            <div className="mt-5 flex flex-col gap-2.5 sm:flex-row">
              {!missing ? (
                <Button
                  type="button"
                  size="lg"
                  className="w-full justify-between sm:w-auto sm:justify-start sm:gap-6"
                  onClick={handleRetry}
                >
                  Try again{" "}
                  <ActionChip>
                    <RefreshCw />
                  </ActionChip>
                </Button>
              ) : null}
              <Button
                asChild
                size="lg"
                variant={missing ? "primary" : "secondary"}
                className={cn("w-full", missing && "justify-between sm:w-auto sm:justify-start sm:gap-6")}
              >
                <Link href="/">
                  Make a sticker {missing ? <ActionChip /> : null}
                </Link>
              </Button>
            </div>
          </CardContent>
        </Card>
      </ExportShell>
    );
  }

  // ---- Ready ---------------------------------------------------------------------------
  const fileName = `whatsapp-sticker-${sticker.id.slice(0, 8)}.webp`;
  const downloadHref = stickerDownloadUrl(sticker.id);
  const shareSupported = canShare === true;

  return (
    <ExportShell>
      <div className="flex flex-wrap items-center gap-2">
        <Badge variant="orange">
          <Check aria-hidden="true" /> Sticker ready
        </Badge>
        <Badge variant="paper">ID {sticker.id.slice(0, 8)}…</Badge>
      </div>
      <h1 className="title-poster mt-3 text-[2.55rem] text-balance min-[400px]:text-[2.9rem] sm:text-[3.8rem]">
        Send it to <span className="text-orange">WhatsApp.</span>
      </h1>
      <p className="mt-3 max-w-2xl text-pretty text-[15px] leading-relaxed text-ink-soft sm:text-base">
        {shareSupported
          ? "Tap the button and pick WhatsApp in your phone's share sheet, then choose the chat. You press send — Sticker Studio can't do that part."
          : "This browser can't open a file share sheet, so download the .webp below and attach it in WhatsApp in a few taps."}
      </p>

      <div className="mt-7 grid gap-5 sm:mt-9 sm:gap-6 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] lg:items-start">
        {/* Preview */}
        <Card className="shadow-ink-sm">
          <CardContent className="space-y-4 p-4 sm:p-5">
            <div className="label-mono flex items-center justify-between gap-2 text-[10px] font-bold">
              <span className="text-ink">Your sticker</span>
              <span className="text-ink-mute">Loops forever · silent</span>
            </div>
            <div className="bg-checker mx-auto flex size-60 items-center justify-center rounded-[1.15rem] border-[1.5px] border-ink shadow-ink-sm sm:size-72">
              {previewUrl ? (
                <PreviewImage
                  src={previewUrl}
                  alt="Animated preview of your sticker"
                  className="size-48 rounded-xl object-contain drop-shadow-[5px_5px_0_rgba(22,23,19,0.85)] sm:size-56"
                />
              ) : (
                <Loader2 className="size-6 animate-spin text-orange" aria-hidden="true" />
              )}
            </div>
            <SpecStats size={sticker.size} durationSeconds={sticker.durationSeconds} />
            <p className="text-xs leading-relaxed text-ink-soft sm:text-[13px]">
              Animated WebP · {formatBytes(sticker.size)} (limit {formatBytes(STICKER_SPEC.maxBytes)}) ·{" "}
              {formatSeconds(sticker.durationSeconds)} long · made {formatShortDate(sticker.createdAt)}. Stays online
              until you delete it.
            </p>
          </CardContent>
        </Card>

        <div className="min-w-0 space-y-5">
          {/* Hand-off actions */}
          <Card className="shadow-orange">
            <CardContent className="p-5 sm:p-6">
              <div className="flex items-start justify-between gap-3">
                <div>
                  <h2 className="title-poster text-[1.95rem] text-balance sm:text-[2.3rem]">
                    Hand it <span className="text-orange">over.</span>
                  </h2>
                  <p className="mt-2 text-sm leading-relaxed text-ink-soft">
                    Pick the route your device supports. Either way, you choose the chat and press send in WhatsApp.
                  </p>
                </div>
                <span
                  aria-hidden="true"
                  className="hidden size-11 shrink-0 place-items-center rounded-[0.8rem] border-[1.5px] border-ink bg-butter shadow-ink-xs min-[420px]:grid"
                >
                  <Share2 className="size-5" />
                </span>
              </div>

              <div className="mt-5 space-y-4">
                {shareSupported ? (
                  <div className="space-y-2">
                    <Button
                      type="button"
                      size="lg"
                      className="w-full justify-between"
                      onClick={handleShare}
                      disabled={shareState === "sharing"}
                    >
                      {shareState === "sharing" ? "Opening share sheet…" : "Share to WhatsApp…"}
                      <ActionChip>{shareState === "sharing" ? <Loader2 className="animate-spin" /> : undefined}</ActionChip>
                    </Button>
                    <p className="text-xs leading-relaxed text-ink-soft">
                      Opens your device&apos;s share sheet with the .webp already attached. Choose WhatsApp (or any
                      app), then tap send. On some phones the sticker arrives as an image or file instead of a
                      ready-made sticker — WhatsApp decides that.
                    </p>
                  </div>
                ) : null}

                {shareState === "shared" && shareMessage ? (
                  <p
                    role="status"
                    className="rounded-[0.9rem] border-[1.5px] border-ink bg-sage-tint px-4 py-3 text-sm leading-relaxed font-semibold"
                  >
                    {shareMessage}
                  </p>
                ) : null}
                {shareState === "error" && shareMessage ? (
                  <p
                    role="alert"
                    className="rounded-[0.9rem] border-[1.5px] border-ink bg-peach/60 px-4 py-3 text-sm leading-relaxed font-semibold"
                  >
                    {shareMessage}
                  </p>
                ) : null}

                {shareSupported ? (
                  <div className="label-mono flex items-center gap-3 text-[9.5px] font-bold text-ink-mute">
                    <span aria-hidden="true" className="h-px flex-1 bg-ink/15" />
                    or do it manually
                    <span aria-hidden="true" className="h-px flex-1 bg-ink/15" />
                  </div>
                ) : null}

                {shareSupported ? (
                  <div className="grid gap-2.5 sm:grid-cols-2">
                    <Button asChild variant="secondary" className="w-full">
                      <a href={downloadHref} download={fileName}>
                        <Download aria-hidden="true" /> Download .webp
                      </a>
                    </Button>
                    <Button asChild variant="secondary" className="w-full">
                      <a href={WHATSAPP_SHARE_URL} target="_blank" rel="noopener noreferrer">
                        <ExternalLink aria-hidden="true" /> Open WhatsApp
                      </a>
                    </Button>
                  </div>
                ) : (
                  <div className="flex flex-col gap-2.5">
                    <Button asChild size="lg" className="w-full justify-between">
                      <a href={downloadHref} download={fileName}>
                        Download .webp{" "}
                        <ActionChip>
                          <Download />
                        </ActionChip>
                      </a>
                    </Button>
                    <Button asChild size="lg" variant="secondary" className="w-full">
                      <a href={WHATSAPP_SHARE_URL} target="_blank" rel="noopener noreferrer">
                        <ExternalLink aria-hidden="true" /> Open WhatsApp
                      </a>
                    </Button>
                  </div>
                )}

                <details
                  open={!shareSupported}
                  className="group rounded-[1rem] border border-ink/15 bg-cream/70 px-4 py-2"
                >
                  <summary className="flex min-h-11 list-none items-center justify-between gap-2 text-sm font-bold">
                    <span className="inline-flex items-center gap-2">
                      <Smartphone className="size-4 shrink-0" aria-hidden="true" /> Attach it in WhatsApp — 3 taps
                    </span>
                    <span className="label-mono text-[9.5px] font-bold text-ink-mute group-open:hidden">Show</span>
                    <span className="label-mono hidden text-[9.5px] font-bold text-ink-mute group-open:inline">Hide</span>
                  </summary>
                  <ol className="mt-1 space-y-3 border-t border-ink/10 pt-3 text-sm leading-relaxed text-ink-soft">
                    <li className="flex gap-2.5">
                      <span className="mt-px shrink-0 font-mono text-[11px] font-bold text-orange">01</span>
                      <span>
                        <strong className="font-bold text-ink">Save the .webp</strong> with the Download button above.
                      </span>
                    </li>
                    <li className="flex gap-2.5">
                      <span className="mt-px shrink-0 font-mono text-[11px] font-bold text-orange">02</span>
                      <span>
                        <strong className="font-bold text-ink">Open WhatsApp</strong> with the button above (or the app
                        yourself) and open the chat where you want the sticker.
                      </span>
                    </li>
                    <li className="flex gap-2.5">
                      <span className="mt-px shrink-0 font-mono text-[11px] font-bold text-orange">03</span>
                      <span>
                        <strong className="font-bold text-ink">Attach the file:</strong> tap the paperclip, choose
                        Document (or Photo) and pick the downloaded .webp. It may show up as an image or file rather
                        than a sticker in your tray — that last step is up to WhatsApp, not the browser.
                      </span>
                    </li>
                  </ol>
                </details>

                <p className="flex gap-2.5 rounded-[0.9rem] border border-ink/15 border-l-[3px] border-l-orange bg-cream px-4 py-3 text-xs leading-relaxed text-ink-soft">
                  <AlertTriangle className="mt-0.5 size-4 shrink-0 text-orange" aria-hidden="true" />
                  <span>
                    No auto-send, no auto-install. Browsers can&apos;t send messages from your WhatsApp, attach files to
                    a chat, or add stickers to your tray for you. Installing a full sticker pack needs a native app.
                  </span>
                </p>
              </div>
            </CardContent>
          </Card>

          {/* Delete + navigation */}
          {deleteState === "deleted" ? (
            <Card className="border-ink bg-ink text-paper shadow-orange">
              <CardContent className="p-5 sm:p-6">
                <span className="label-mono inline-flex items-center gap-2 text-[10.5px] font-bold text-paper/70">
                  <span aria-hidden="true" className="size-2 shrink-0 bg-orange" /> Aftercare
                </span>
                <h2 className="title-poster mt-3 text-[1.95rem] text-balance sm:text-[2.2rem]">
                  Sticker <span className="text-orange">deleted.</span>
                </h2>
                <p className="mt-2 text-sm leading-relaxed text-paper/70">
                  Its link and file no longer work. Nobody can open it now.
                </p>
                <Button asChild variant="secondary" className="mt-5 w-full justify-between sm:w-auto sm:justify-start sm:gap-6">
                  <Link href="/">
                    Make a new sticker <ActionChip />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ) : (
            <Card className="shadow-ink-xs">
              <CardContent className="space-y-3 p-4 sm:p-5">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="text-[15px] font-bold">Done with this sticker?</p>
                    <p className="mt-0.5 text-sm text-ink-soft">Deleting removes the file and its link for good.</p>
                  </div>
                  {hasToken && deleteState === "idle" ? (
                    <Button
                      type="button"
                      variant="secondary"
                      size="sm"
                      onClick={() => {
                        setDeleteState("confirm");
                        setDeleteError(null);
                      }}
                    >
                      <Trash2 aria-hidden="true" /> Delete sticker
                    </Button>
                  ) : null}
                </div>

                {!hasToken ? (
                  <p className="text-xs leading-relaxed text-ink-soft">
                    Only the browser that made this sticker can delete it — the one-time delete key isn&apos;t saved on
                    this device. The source files still expire on their own, but the sticker stays until its creator
                    removes it.
                  </p>
                ) : null}

                {deleteState === "confirm" || deleteState === "deleting" ? (
                  <div className="space-y-3 rounded-[0.95rem] border-[1.5px] border-ink bg-peach/40 p-4">
                    <p className="text-sm font-bold">Delete this sticker permanently?</p>
                    <p className="text-sm leading-relaxed text-ink-soft">
                      The download link and preview stop working immediately. This can&apos;t be undone.
                    </p>
                    {deleteError ? (
                      <p role="alert" className="text-sm font-bold">
                        {deleteError}
                      </p>
                    ) : null}
                    <div className="flex flex-col gap-2.5 min-[420px]:flex-row">
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={handleDelete}
                        disabled={deleteState === "deleting"}
                        className="w-full min-[420px]:w-auto"
                      >
                        {deleteState === "deleting" ? (
                          <>
                            <Loader2 className="animate-spin" aria-hidden="true" /> Deleting…
                          </>
                        ) : (
                          <>
                            <Trash2 aria-hidden="true" /> Delete permanently
                          </>
                        )}
                      </Button>
                      <Button
                        type="button"
                        variant="secondary"
                        size="sm"
                        disabled={deleteState === "deleting"}
                        onClick={() => {
                          setDeleteState("idle");
                          setDeleteError(null);
                        }}
                        className="w-full min-[420px]:w-auto"
                      >
                        Keep it
                      </Button>
                    </div>
                  </div>
                ) : null}

                <div className="border-t border-ink/10 pt-1">
                  <Link
                    href="/"
                    className="label-mono -ml-2 inline-flex min-h-11 items-center gap-1.5 rounded-full px-2 text-[10.5px] font-bold text-ink-soft underline-offset-4 transition-colors hover:text-ink hover:underline focus-visible:ring-2 focus-visible:ring-ink focus-visible:outline-none"
                  >
                    <ArrowLeft className="size-4" aria-hidden="true" /> Make another sticker
                  </Link>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </ExportShell>
  );
}
