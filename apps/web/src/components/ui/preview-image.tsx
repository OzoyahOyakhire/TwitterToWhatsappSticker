"use client";

import { useState } from "react";
import { ImageOff } from "lucide-react";
import { cn } from "@/lib/utils";

/**
 * Animated WebP preview.
 *
 * Previews are either short-lived signed URLs (R2 / local storage) or local
 * blob URLs, so they bypass `next/image`. If the file can't be loaded (expired
 * link, unreachable bucket, offline, storage misconfigured) we show a calm
 * placeholder instead of the browser's broken-image icon and stray alt text.
 */
export function PreviewImage({ src, alt, className }: { src: string; alt: string; className?: string }) {
  // Remember which src failed instead of a boolean, so a new src (e.g. a fresh
  // signed URL) automatically gets another chance without a reset effect.
  const [failedSrc, setFailedSrc] = useState<string | null>(null);

  if (failedSrc === src) {
    return (
      <span
        role="img"
        aria-label={alt}
        className={cn(
          "flex flex-col items-center justify-center gap-2 rounded-xl border border-dashed border-ink/25 bg-paper/80 p-3 text-center",
          className,
        )}
      >
        <ImageOff className="size-5 shrink-0 text-ink-mute" aria-hidden="true" />
        <span className="label-mono block text-[9px] leading-[1.5] font-bold text-ink-soft">
          Preview didn&apos;t load
          <br />
          Try the download instead
        </span>
      </span>
    );
  }

  return (
    // eslint-disable-next-line @next/next/no-img-element -- animated WebP from signed / blob URLs
    <img
      src={src}
      alt={alt}
      width={512}
      height={512}
      onError={() => setFailedSrc(src)}
      className={className}
    />
  );
}
