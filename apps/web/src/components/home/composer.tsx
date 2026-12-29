"use client";

import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Link2, Loader2, Upload, X } from "lucide-react";
import { UPLOAD_LIMITS } from "@whatsapp-sticker/shared/media";
import { ActionChip } from "@/components/ui/action-chip";
import { Button } from "@/components/ui/button";
import { Card, CardContent } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ApiClientError, getCapabilities, requestExtraction, uploadAnimation } from "@/lib/client/api";
import { formatBytes, formatCountdown, friendlyJobError } from "@/lib/client/format";
import { rememberJobLabel, rememberSticker } from "@/lib/client/sticker-store";
import { cn } from "@/lib/utils";

const MAX_UPLOAD_MB = Math.floor(UPLOAD_LIMITS.maxSourceBytes / (1024 * 1024));
const TRIM_OPTIONS = [
  { seconds: 10, label: "10 s" },
  { seconds: 5, label: "5 s" },
  { seconds: 3, label: "3 s" },
] as const;
const ACCEPT =
  ".mp4,.webm,.gif,.apng,.png,video/mp4,video/webm,image/gif,image/apng,image/png";

type Mode = "upload" | "link";
type Phase = "idle" | "uploading" | "starting";

interface ComposerError {
  title: string;
  message: string;
  code?: string;
}

function toComposerError(error: unknown): ComposerError {
  if (error instanceof ApiClientError) {
    const friendly = friendlyJobError(error.code, error.message);
    const message =
      error.code === "RATE_LIMITED" && error.retryAfterSeconds
        ? `Too many requests. Try again in about ${formatCountdown(error.retryAfterSeconds)}.`
        : error.message || friendly.message;
    return { title: friendly.title, message, code: error.code };
  }
  return { title: "Something went wrong", message: "Please try again in a moment." };
}

export function Composer() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("upload");
  const [file, setFile] = useState<File | null>(null);
  const [dragActive, setDragActive] = useState(false);
  const [trimSeconds, setTrimSeconds] = useState<number>(10);
  const [linkValue, setLinkValue] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [uploadProgress, setUploadProgress] = useState(0);
  const [error, setError] = useState<ComposerError | null>(null);
  const [extractionEnabled, setExtractionEnabled] = useState<boolean | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getCapabilities({ signal: controller.signal })
      .then((capabilities) => setExtractionEnabled(capabilities.extractionEnabled))
      .catch(() => {
        if (!controller.signal.aborted) setExtractionEnabled(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  const busy = phase !== "idle";

  function switchMode(next: string) {
    if (busy) return;
    setMode(next === "link" ? "link" : "upload");
    setError(null);
  }

  function acceptFile(candidate: File | null | undefined) {
    if (busy) return;
    setError(null);
    if (!candidate) return;
    if (candidate.size === 0) {
      setError({ title: "That file is empty", message: "Pick an animation with moving frames." });
      return;
    }
    if (candidate.size > UPLOAD_LIMITS.maxSourceBytes) {
      setError({
        title: "That file is too large",
        message: `The source needs to stay under ${MAX_UPLOAD_MB} MB. Trim it down and try again.`,
        code: "FILE_TOO_LARGE",
      });
      return;
    }
    setFile(candidate);
  }

  function handleDragOver(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    if (!busy) setDragActive(true);
  }

  function handleDragLeave(event: DragEvent<HTMLLabelElement>) {
    if (event.currentTarget.contains(event.relatedTarget as Node | null)) return;
    setDragActive(false);
  }

  function handleDrop(event: DragEvent<HTMLLabelElement>) {
    event.preventDefault();
    setDragActive(false);
    if (busy) return;
    const dropped = event.dataTransfer.files?.[0];
    if (dropped) {
      setMode("upload");
      acceptFile(dropped);
    }
  }

  async function handleUpload() {
    if (!file || busy) return;
    setError(null);
    setPhase("uploading");
    setUploadProgress(0);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const response = await uploadAnimation(file, {
        trimToSeconds: trimSeconds,
        signal: controller.signal,
        onProgress: (fraction) => setUploadProgress(fraction),
      });
      rememberSticker({
        id: response.conversion.id,
        deleteToken: response.deleteToken,
        createdAt: new Date().toISOString(),
        label: file.name.slice(0, 120),
      });
      rememberJobLabel(response.conversion.id, file.name);
      router.push(`/editor/${response.conversion.id}`);
    } catch (caught) {
      abortRef.current = null;
      setPhase("idle");
      if (caught instanceof ApiClientError && caught.message === "The upload was cancelled.") return;
      setError(toComposerError(caught));
    }
  }

  async function handleLinkSubmit(event: FormEvent<HTMLFormElement>) {
    event.preventDefault();
    if (busy) return;
    const trimmed = linkValue.trim();
    if (trimmed.length < 8) {
      setError({ title: "Paste the full link", message: "The link looks too short. Copy the whole post or media URL." });
      return;
    }
    setError(null);
    setPhase("starting");
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const response = await requestExtraction(trimmed, { signal: controller.signal });
      let label = "Link";
      try {
        label = new URL(trimmed).hostname.replace(/^www\./, "");
      } catch {
        label = "Link";
      }
      rememberSticker({
        id: response.conversion.id,
        deleteToken: response.deleteToken,
        createdAt: new Date().toISOString(),
        label,
      });
      rememberJobLabel(response.conversion.id, label);
      router.push(`/editor/${response.conversion.id}`);
    } catch (caught) {
      abortRef.current = null;
      setPhase("idle");
      if (caught instanceof ApiClientError && caught.code === "EXTRACTION_DISABLED") setExtractionEnabled(false);
      setError(toComposerError(caught));
    }
  }

  function cancelUpload() {
    abortRef.current?.abort();
  }

  return (
    <div className="w-full rounded-[1.8rem] border border-white/90 bg-white/55 p-1.5 shadow-soft backdrop-blur-[2px]">
      <Card className="w-full overflow-hidden rounded-[1.45rem] bg-paper shadow-orange">
        <CardContent className="p-4 sm:p-5">
          <div className="mb-3.5 flex flex-wrap items-center justify-between gap-x-3 gap-y-1">
            <span className="label-mono inline-flex items-center gap-2 text-[10.5px] font-bold text-ink">
              <span aria-hidden="true" className="size-2 bg-orange" />
              Module 01 — Input
            </span>
            <span className="label-mono text-[10px] text-ink-mute">Free · no account</span>
          </div>

          <Tabs value={mode} onValueChange={switchMode}>
            <TabsList aria-label="Choose a source">
              <TabsTrigger value="upload" disabled={busy}>
                <Upload aria-hidden="true" /> Upload file
              </TabsTrigger>
              <TabsTrigger value="link" disabled={busy}>
                <Link2 aria-hidden="true" /> Paste link
              </TabsTrigger>
            </TabsList>

            <TabsContent value="upload" className="space-y-3.5">
              <label
                htmlFor="sticker-file"
                onDragOver={handleDragOver}
                onDragLeave={handleDragLeave}
                onDrop={handleDrop}
                className={cn(
                  "flex cursor-pointer items-center gap-3 rounded-[1rem] border-[1.5px] border-dashed border-ink px-3.5 py-3.5 transition-colors focus-within:ring-2 focus-within:ring-ink focus-within:ring-offset-2 focus-within:ring-offset-paper sm:px-4",
                  dragActive ? "bg-butter/60" : "bg-sage-tint hover:bg-butter/30",
                  busy && "pointer-events-none opacity-70",
                )}
              >
                <input
                  id="sticker-file"
                  type="file"
                  accept={ACCEPT}
                  className="sr-only"
                  disabled={busy}
                  onChange={(event) => {
                    acceptFile(event.target.files?.[0]);
                    event.target.value = "";
                  }}
                />
                <span className="grid size-11 shrink-0 place-items-center rounded-full border-[1.5px] border-ink bg-paper text-ink">
                  <Upload className="size-4" aria-hidden="true" />
                </span>
                {file ? (
                  <span className="min-w-0 flex-1">
                    <span className="block truncate text-[15px] font-bold">{file.name}</span>
                    <span className="label-mono mt-1 block text-[10px] leading-none font-bold text-ink-soft">
                      {formatBytes(file.size)} / ready to cut
                    </span>
                  </span>
                ) : (
                  <span className="min-w-0 flex-1">
                    <span className="block text-[15px] leading-snug font-bold">Drop your clip here, or browse</span>
                    <span className="label-mono mt-1 block text-[10px] leading-relaxed font-bold text-ink-soft">
                      MP4 · WebM · GIF · APNG /{" "}
                      <span className="whitespace-nowrap">up to {MAX_UPLOAD_MB} MB</span>
                    </span>
                  </span>
                )}
                {file ? (
                  <span className="label-mono shrink-0 self-center text-[10px] font-bold text-ink-soft underline decoration-ink/40 underline-offset-4">
                    Change
                  </span>
                ) : null}
              </label>

              <fieldset className="flex flex-wrap items-center gap-x-1.5 gap-y-2">
                <legend className="sr-only">Maximum sticker length</legend>
                <span className="label-mono mr-1 text-[10px] font-bold text-ink-mute">Max length</span>
                {TRIM_OPTIONS.map((option) => {
                  const selected = trimSeconds === option.seconds;
                  return (
                    <button
                      key={option.seconds}
                      type="button"
                      aria-pressed={selected}
                      disabled={busy}
                      onClick={() => setTrimSeconds(option.seconds)}
                      className={cn(
                        "h-11 min-w-11 cursor-pointer rounded-full border-[1.5px] border-ink px-3.5 text-sm font-bold transition-colors focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper focus-visible:outline-none disabled:pointer-events-none disabled:opacity-55",
                        selected ? "bg-ink text-paper" : "bg-paper text-ink hover:bg-butter/40",
                      )}
                    >
                      {option.label}
                    </button>
                  );
                })}
              </fieldset>

              <Button
                type="button"
                size="lg"
                className="w-full justify-between"
                onClick={handleUpload}
                disabled={!file || busy}
              >
                {phase === "uploading" ? (
                  <>
                    Uploading… {Math.round(uploadProgress * 100)}%{" "}
                    <ActionChip>
                      <Loader2 className="animate-spin" />
                    </ActionChip>
                  </>
                ) : (
                  <>
                    Make my sticker <ActionChip />
                  </>
                )}
              </Button>

              {phase === "uploading" ? (
                <div className="space-y-2">
                  <Progress value={Math.round(uploadProgress * 100)} label="Upload progress" />
                  <div className="flex items-center justify-between gap-3 text-xs font-semibold text-ink-soft">
                    <span>Sending your clip to the converter…</span>
                    <button
                      type="button"
                      onClick={cancelUpload}
                      className="label-mono -my-1.5 inline-flex min-h-11 shrink-0 cursor-pointer items-center gap-1 rounded-full px-2 text-[10px] font-bold text-ink underline-offset-4 hover:underline focus-visible:ring-2 focus-visible:ring-ink focus-visible:outline-none"
                    >
                      <X className="size-3.5" aria-hidden="true" /> Cancel
                    </button>
                  </div>
                </div>
              ) : null}
            </TabsContent>

            <TabsContent value="link" className="space-y-3.5">
              <form onSubmit={handleLinkSubmit} className="space-y-3.5">
                <div className="space-y-2">
                  <label htmlFor="sticker-link" className="label-mono block text-[10px] font-bold text-ink-soft">
                    Link to a post or animation
                  </label>
                  <Input
                    id="sticker-link"
                    type="url"
                    inputMode="url"
                    autoComplete="url"
                    placeholder="https://x.com/…/status/…"
                    value={linkValue}
                    onChange={(event) => setLinkValue(event.target.value)}
                    disabled={busy || extractionEnabled === false}
                    aria-describedby="sticker-link-hint"
                  />
                  <p id="sticker-link-hint" className="text-xs leading-relaxed text-ink-soft sm:text-[13px]">
                    {extractionEnabled === false
                      ? "Link extraction is switched off on this server. Upload the file instead — it works exactly the same."
                      : extractionEnabled === null
                        ? "Checking whether link extraction is available…"
                        : "Public links only. X/Twitter links go through a third-party downloader and can fail if the post is private or the service changes."}
                  </p>
                </div>
                <Button
                  type="submit"
                  size="lg"
                  className="w-full justify-between"
                  disabled={busy || extractionEnabled !== true}
                >
                  {phase === "starting" ? (
                    <>
                      Starting…{" "}
                      <ActionChip>
                        <Loader2 className="animate-spin" />
                      </ActionChip>
                    </>
                  ) : (
                    <>
                      Fetch &amp; convert <ActionChip />
                    </>
                  )}
                </Button>
              </form>
            </TabsContent>
          </Tabs>

          {error ? (
            <div
              role="alert"
              className="mt-3.5 flex items-start gap-3 rounded-[1rem] border border-ink/15 border-l-[3px] border-l-orange bg-peach/35 px-4 py-3.5"
            >
              <AlertTriangle className="mt-0.5 size-4 shrink-0 text-orange" aria-hidden="true" />
              <div className="min-w-0 space-y-1">
                <p className="text-sm font-bold text-ink">{error.title}</p>
                <p className="text-sm leading-relaxed break-words text-ink-soft">{error.message}</p>
                {error.code ? <p className="label-mono text-[10px] text-ink-mute">{error.code}</p> : null}
              </div>
            </div>
          ) : null}

          <p className="label-mono mt-3.5 text-center text-[9.5px] leading-relaxed font-bold text-ink-mute">
            <span className="block min-[380px]:inline">512 × 512 · ≤ 500 KB</span>
            <span aria-hidden="true" className="mx-1.5 hidden min-[380px]:inline">
              ·
            </span>
            <span className="block min-[380px]:inline">Sources auto-delete in 24 h</span>
          </p>
        </CardContent>
      </Card>
    </div>
  );
}
