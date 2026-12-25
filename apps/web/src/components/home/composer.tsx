"use client";

import { useEffect, useRef, useState, type DragEvent, type FormEvent } from "react";
import { useRouter } from "next/navigation";
import { AlertTriangle, Link2, Loader2, Sparkles, Upload, X } from "lucide-react";
import { UPLOAD_LIMITS } from "@whatsapp-sticker/shared/media";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Input } from "@/components/ui/input";
import { Progress } from "@/components/ui/progress";
import { Tabs, TabsContent, TabsList, TabsTrigger } from "@/components/ui/tabs";
import { ApiClientError, getCapabilities, requestExtraction, uploadAnimation } from "@/lib/client/api";
import { formatBytes, formatCountdown, friendlyJobError } from "@/lib/client/format";
import { rememberJobLabel, rememberSticker } from "@/lib/client/sticker-store";
import { cn } from "@/lib/utils";

const MAX_UPLOAD_MB = Math.floor(UPLOAD_LIMITS.maxSourceBytes / (1024 * 1024));
const TRIM_OPTIONS = [
  { seconds: 10, label: "Up to 10 s" },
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
    <Card className="w-full overflow-hidden shadow-pop-lg">
      <CardHeader>
        <div className="flex flex-wrap items-center justify-between gap-2">
          <CardTitle>Make a sticker</CardTitle>
          <Badge variant="lime">Free · no account</Badge>
        </div>
        <CardDescription>
          Add an animation. We trim it to fit, square it to 512×512 and keep it under 500 KB.
        </CardDescription>
      </CardHeader>
      <CardContent className="space-y-5">
        <Tabs value={mode} onValueChange={switchMode}>
          <TabsList aria-label="Choose a source">
            <TabsTrigger value="upload" disabled={busy}>
              <Upload aria-hidden="true" /> Upload file
            </TabsTrigger>
            <TabsTrigger value="link" disabled={busy}>
              <Link2 aria-hidden="true" /> Paste link
            </TabsTrigger>
          </TabsList>

          <TabsContent value="upload" className="space-y-4">
            <label
              htmlFor="sticker-file"
              onDragOver={handleDragOver}
              onDragLeave={handleDragLeave}
              onDrop={handleDrop}
              className={cn(
                "flex cursor-pointer flex-col items-center justify-center gap-3 rounded-3xl border-2 border-dashed border-ink px-5 py-8 text-center transition-colors focus-within:ring-2 focus-within:ring-ink focus-within:ring-offset-2 focus-within:ring-offset-paper",
                dragActive ? "bg-lime/60" : "bg-cream hover:bg-lime/25",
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
              <span className="flex size-12 items-center justify-center rounded-2xl border-2 border-ink bg-lime shadow-pop-sm">
                <Upload className="size-5" aria-hidden="true" />
              </span>
              {file ? (
                <span className="space-y-1">
                  <span className="block text-base font-extrabold break-all">{file.name}</span>
                  <span className="block text-sm text-ink-soft">
                    {formatBytes(file.size)} · click or drop another file to replace it
                  </span>
                </span>
              ) : (
                <span className="space-y-1">
                  <span className="block text-base font-extrabold">Drop your clip here, or browse</span>
                  <span className="block text-sm text-ink-soft">
                    MP4, WebM, animated GIF or APNG · up to {MAX_UPLOAD_MB} MB · 3 minutes
                  </span>
                </span>
              )}
            </label>

            <fieldset className="flex flex-wrap items-center gap-2">
              <legend className="sr-only">Maximum sticker length</legend>
              <span className="mr-1 text-sm font-bold text-ink-soft">Max length</span>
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
                      "h-9 rounded-full border-2 border-ink px-4 text-sm font-bold transition-colors focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-paper disabled:opacity-55",
                      selected ? "bg-ink text-cream" : "bg-paper text-ink hover:bg-lime/40",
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
              className="w-full"
              onClick={handleUpload}
              disabled={!file || busy}
            >
              {phase === "uploading" ? (
                <>
                  <Loader2 className="animate-spin" aria-hidden="true" />
                  Uploading… {Math.round(uploadProgress * 100)}%
                </>
              ) : (
                <>
                  <Sparkles aria-hidden="true" />
                  Make my sticker
                </>
              )}
            </Button>
            {phase === "uploading" ? (
              <div className="space-y-2">
                <Progress value={Math.round(uploadProgress * 100)} label="Upload progress" />
                <div className="flex items-center justify-between text-xs font-bold text-ink-soft">
                  <span>Sending your clip to the converter…</span>
                  <button
                    type="button"
                    onClick={cancelUpload}
                    className="inline-flex items-center gap-1 rounded-full px-2 py-1 underline-offset-2 hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
                  >
                    <X className="size-3.5" aria-hidden="true" /> Cancel
                  </button>
                </div>
              </div>
            ) : null}
          </TabsContent>

          <TabsContent value="link" className="space-y-4">
            <form onSubmit={handleLinkSubmit} className="space-y-4">
              <div className="space-y-2">
                <label htmlFor="sticker-link" className="block text-sm font-bold">
                  Link to a post or animation
                </label>
                <Input
                  id="sticker-link"
                  type="url"
                  inputMode="url"
                  autoComplete="url"
                  placeholder="https://x.com/…/status/… or https://example.com/cat.gif"
                  value={linkValue}
                  onChange={(event) => setLinkValue(event.target.value)}
                  disabled={busy || extractionEnabled === false}
                  aria-describedby="sticker-link-hint"
                />
                <p id="sticker-link-hint" className="text-sm leading-relaxed text-ink-soft">
                  {extractionEnabled === false
                    ? "Link extraction is switched off on this server. Upload the file instead — it works exactly the same."
                    : extractionEnabled === null
                      ? "Checking whether link extraction is available…"
                      : "Public links only. X/Twitter links go through a third-party downloader and can fail if the post is private or the service changes."}
                </p>
              </div>
              <Button type="submit" size="lg" className="w-full" disabled={busy || extractionEnabled !== true}>
                {phase === "starting" ? (
                  <>
                    <Loader2 className="animate-spin" aria-hidden="true" />
                    Starting…
                  </>
                ) : (
                  <>
                    <Link2 aria-hidden="true" />
                    Fetch &amp; convert
                  </>
                )}
              </Button>
            </form>
          </TabsContent>
        </Tabs>

        {error ? (
          <div
            role="alert"
            className="flex items-start gap-3 rounded-2xl border-2 border-ink bg-coral/20 p-4"
          >
            <AlertTriangle className="mt-0.5 size-5 shrink-0" aria-hidden="true" />
            <div className="min-w-0 space-y-1">
              <p className="text-sm font-extrabold">{error.title}</p>
              <p className="text-sm leading-relaxed break-words text-ink-soft">{error.message}</p>
              {error.code ? (
                <p className="font-mono text-[11px] tracking-wide text-ink-soft/80">{error.code}</p>
              ) : null}
            </div>
          </div>
        ) : null}
      </CardContent>
    </Card>
  );
}
