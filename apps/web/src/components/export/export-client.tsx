"use client";

import { useEffect, useRef, useState, type MouseEvent } from "react";
import Link from "next/link";
import {
  AlertTriangle,
  ArrowRight,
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
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { ApiClientError, deleteSticker, getSticker, stickerDownloadUrl } from "@/lib/client/api";
import { formatBytes, formatSeconds, formatShortDate } from "@/lib/client/format";
import { forgetSticker, getOwnedSticker, rememberSticker } from "@/lib/client/sticker-store";

/** Opens WhatsApp with a short prepared message; the user still picks the chat and attaches the file. */
const WHATSAPP_SHARE_URL = `https://wa.me/?text=${encodeURIComponent("Made with Sticker Studio")}`;

const CHECKERBOARD = {
  backgroundImage: "repeating-conic-gradient(#e8e3d2 0% 25%, #fffdf5 0% 50%)",
  backgroundSize: "24px 24px",
} as const;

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
      <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
        <div className="space-y-3">
          <Badge variant="paper">Preparing your sticker</Badge>
          <h1 className="text-4xl font-black tracking-tight sm:text-5xl">Send it to WhatsApp.</h1>
        </div>
        <Card className="mt-8">
          <CardContent className="flex items-center gap-3">
            <Loader2 className="size-5 animate-spin" aria-hidden="true" />
            <p className="font-bold">Fetching the sticker file and getting it ready to share…</p>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ---- Missing / error ---------------------------------------------------------------
  if (loadState === "missing" || loadState === "error" || !sticker) {
    const missing = loadState === "missing";
    return (
      <div className="mx-auto w-full max-w-xl px-4 py-16 sm:px-6">
        <Card>
          <CardHeader>
            <div className="mb-2 flex size-12 items-center justify-center rounded-2xl border-2 border-ink bg-sun shadow-pop-sm">
              <AlertTriangle className="size-5" aria-hidden="true" />
            </div>
            <CardTitle>
              {missing ? "This sticker isn't here anymore" : (loadError?.title ?? "We couldn't load this sticker")}
            </CardTitle>
            <CardDescription>
              {missing
                ? "It may have been deleted by its creator, or the link is wrong. Stickers live only until they're removed."
                : (loadError?.message ?? "Please try again in a moment.")}
            </CardDescription>
          </CardHeader>
          <CardContent className="flex flex-wrap gap-3">
            {!missing ? (
              <Button type="button" variant="primary" onClick={handleRetry}>
                <RefreshCw aria-hidden="true" /> Try again
              </Button>
            ) : null}
            <Button asChild variant={missing ? "primary" : "secondary"}>
              <Link href="/">
                Make a sticker <ArrowRight aria-hidden="true" />
              </Link>
            </Button>
          </CardContent>
        </Card>
      </div>
    );
  }

  // ---- Ready ---------------------------------------------------------------------------
  const fileName = `whatsapp-sticker-${sticker.id.slice(0, 8)}.webp`;
  const downloadHref = stickerDownloadUrl(sticker.id);
  const shareSupported = canShare === true;

  return (
    <div className="mx-auto w-full max-w-5xl px-4 py-10 sm:px-6 sm:py-14">
      <div className="space-y-3">
        <div className="flex flex-wrap items-center gap-2">
          <Badge variant="lime">
            <Check aria-hidden="true" /> Sticker ready
          </Badge>
          <Badge variant="paper">ID {sticker.id.slice(0, 8)}…</Badge>
        </div>
        <h1 className="text-balance text-4xl font-black tracking-tight sm:text-5xl">Send it to WhatsApp.</h1>
        <p className="max-w-2xl text-pretty text-base leading-relaxed text-ink-soft sm:text-lg">
          {shareSupported
            ? "Tap the button and pick WhatsApp in your phone's share sheet, then choose the chat. You press send — Sticker Studio can't do that part."
            : "This browser can't open a file share sheet, so download the .webp below and attach it in WhatsApp in a few taps."}
        </p>
      </div>

      <div className="mt-8 grid gap-6 lg:grid-cols-[minmax(0,0.95fr)_minmax(0,1.05fr)] lg:items-start">
        {/* Preview */}
        <Card className="overflow-hidden">
          <CardContent className="space-y-5">
            <div className="flex items-center justify-between gap-2">
              <span className="text-sm font-extrabold">Your sticker</span>
              <span className="text-xs font-bold text-ink-soft">loops forever · silent</span>
            </div>
            <div
              className="mx-auto flex size-64 items-center justify-center rounded-3xl border-2 border-ink shadow-pop sm:size-72"
              style={CHECKERBOARD}
            >
              {previewUrl ? (
                <img
                  src={previewUrl}
                  alt="Animated preview of your sticker"
                  width={512}
                  height={512}
                  className="size-52 rounded-2xl object-contain drop-shadow-[6px_6px_0_rgba(13,27,18,0.85)] sm:size-60"
                />
              ) : (
                <Loader2 className="size-6 animate-spin" aria-hidden="true" />
              )}
            </div>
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
            <p className="text-xs leading-relaxed text-ink-soft">
              Animated WebP · {formatBytes(sticker.size)} (limit {formatBytes(STICKER_SPEC.maxBytes)}) ·{" "}
              {formatSeconds(sticker.durationSeconds)} long · made {formatShortDate(sticker.createdAt)}. Stays online
              until you delete it.
            </p>
          </CardContent>
        </Card>

        <div className="space-y-6">
          {/* Hand-off actions */}
          <Card className="shadow-pop-lg">
            <CardHeader>
              <div className="mb-1 flex size-12 items-center justify-center rounded-2xl border-2 border-ink bg-lime shadow-pop-sm">
                <Share2 className="size-5" aria-hidden="true" />
              </div>
              <CardTitle>Hand it over</CardTitle>
              <CardDescription>
                Pick the route your device supports. Either way, you choose the chat and press send in WhatsApp.
              </CardDescription>
            </CardHeader>
            <CardContent className="space-y-4">
              {shareSupported ? (
                <div className="space-y-2">
                  <Button
                    type="button"
                    size="lg"
                    className="w-full"
                    onClick={handleShare}
                    disabled={shareState === "sharing"}
                  >
                    {shareState === "sharing" ? (
                      <>
                        <Loader2 className="animate-spin" aria-hidden="true" /> Opening share sheet…
                      </>
                    ) : (
                      <>
                        <Share2 aria-hidden="true" /> Share to WhatsApp…
                      </>
                    )}
                  </Button>
                  <p className="text-xs leading-relaxed text-ink-soft">
                    Opens your device&apos;s share sheet with the .webp already attached. Choose WhatsApp (or any app),
                    then tap send. On some phones the sticker arrives as an image or file instead of a ready-made
                    sticker — WhatsApp decides that.
                  </p>
                </div>
              ) : null}

              {shareState === "shared" && shareMessage ? (
                <p role="status" className="rounded-2xl border-2 border-ink bg-lime/40 px-4 py-3 text-sm leading-relaxed font-bold">
                  {shareMessage}
                </p>
              ) : null}
              {shareState === "error" && shareMessage ? (
                <p role="alert" className="rounded-2xl border-2 border-ink bg-coral/20 px-4 py-3 text-sm leading-relaxed font-bold">
                  {shareMessage}
                </p>
              ) : null}

              {shareSupported ? (
                <div className="flex items-center gap-3 text-[11px] font-extrabold tracking-wide text-ink-soft uppercase">
                  <span className="h-0.5 flex-1 bg-ink/15" /> or do it manually <span className="h-0.5 flex-1 bg-ink/15" />
                </div>
              ) : null}

              {shareSupported ? (
                <div className="flex flex-wrap gap-3">
                  <Button asChild variant="secondary" className="flex-1">
                    <a href={downloadHref} download={fileName}>
                      <Download aria-hidden="true" /> Download .webp
                    </a>
                  </Button>
                  <Button asChild variant="secondary" className="flex-1">
                    <a href={WHATSAPP_SHARE_URL} target="_blank" rel="noopener noreferrer">
                      <ExternalLink aria-hidden="true" /> Open WhatsApp
                    </a>
                  </Button>
                </div>
              ) : (
                <div className="space-y-3">
                  <Button asChild size="lg" variant="primary" className="w-full">
                    <a href={downloadHref} download={fileName}>
                      <Download aria-hidden="true" /> Download .webp
                    </a>
                  </Button>
                  <Button asChild size="lg" variant="secondary" className="w-full">
                    <a href={WHATSAPP_SHARE_URL} target="_blank" rel="noopener noreferrer">
                      <ExternalLink aria-hidden="true" /> Open WhatsApp
                    </a>
                  </Button>
                </div>
              )}

              <details open={!shareSupported} className="group rounded-2xl border-2 border-ink bg-cream px-4 py-3">
                <summary className="flex list-none items-center justify-between gap-2 text-sm font-extrabold">
                  <span className="inline-flex items-center gap-2">
                    <Smartphone className="size-4" aria-hidden="true" /> Attach it in WhatsApp — 3 taps
                  </span>
                  <span className="text-xs font-bold text-ink-soft group-open:hidden">Show</span>
                  <span className="hidden text-xs font-bold text-ink-soft group-open:inline">Hide</span>
                </summary>
                <ol className="mt-3 space-y-3 text-sm leading-relaxed text-ink-soft">
                  <li className="flex gap-2.5">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-paper text-[11px] font-extrabold text-ink">
                      1
                    </span>
                    <span>
                      <strong className="font-bold text-ink">Save the .webp</strong> with the Download button above.
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-paper text-[11px] font-extrabold text-ink">
                      2
                    </span>
                    <span>
                      <strong className="font-bold text-ink">Open WhatsApp</strong> with the button above (or the app
                      yourself) and open the chat where you want the sticker.
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <span className="flex size-5 shrink-0 items-center justify-center rounded-full border-2 border-ink bg-paper text-[11px] font-extrabold text-ink">
                      3
                    </span>
                    <span>
                      <strong className="font-bold text-ink">Attach the file:</strong> tap the paperclip, choose
                      Document (or Photo) and pick the downloaded .webp. It may show up as an image or file rather than
                      a sticker in your tray — that last step is up to WhatsApp, not the browser.
                    </span>
                  </li>
                </ol>
              </details>

              <p className="flex gap-2.5 rounded-2xl border-2 border-dashed border-ink px-4 py-3 text-xs leading-relaxed text-ink-soft">
                <AlertTriangle className="mt-0.5 size-4 shrink-0" aria-hidden="true" />
                <span>
                  No auto-send, no auto-install. Browsers can&apos;t send messages from your WhatsApp, attach files to a
                  chat, or add stickers to your tray for you. Installing a full sticker pack needs a native app.
                </span>
              </p>
            </CardContent>
          </Card>

          {/* Delete + navigation */}
          {deleteState === "deleted" ? (
            <Card className="border-ink bg-ink text-cream shadow-pop">
              <CardHeader>
                <CardTitle className="text-cream">Sticker deleted</CardTitle>
                <CardDescription className="text-cream/75">
                  Its link and file no longer work. Nobody can open it now.
                </CardDescription>
              </CardHeader>
              <CardContent className="flex flex-wrap gap-3">
                <Button asChild variant="primary">
                  <Link href="/">
                    Make a new sticker <ArrowRight aria-hidden="true" />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          ) : (
            <Card>
              <CardContent className="flex flex-col gap-3">
                <div className="flex flex-wrap items-center justify-between gap-3">
                  <div>
                    <p className="font-extrabold">Done with this sticker?</p>
                    <p className="text-sm text-ink-soft">Deleting removes the file and its link for good.</p>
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
                  <div className="space-y-3 rounded-2xl border-2 border-ink bg-coral/20 p-4">
                    <p className="text-sm font-extrabold">Delete this sticker permanently?</p>
                    <p className="text-sm leading-relaxed text-ink-soft">
                      The download link and preview stop working immediately. This can&apos;t be undone.
                    </p>
                    {deleteError ? (
                      <p role="alert" className="text-sm font-bold">
                        {deleteError}
                      </p>
                    ) : null}
                    <div className="flex flex-wrap gap-3">
                      <Button
                        type="button"
                        variant="danger"
                        size="sm"
                        onClick={handleDelete}
                        disabled={deleteState === "deleting"}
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
                      >
                        Keep it
                      </Button>
                    </div>
                  </div>
                ) : null}

                <div className="flex flex-wrap gap-3 pt-1">
                  <Button asChild variant="ghost" size="sm">
                    <Link href="/">← Make another sticker</Link>
                  </Button>
                </div>
              </CardContent>
            </Card>
          )}
        </div>
      </div>
    </div>
  );
}
