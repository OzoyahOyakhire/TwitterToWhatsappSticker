"use client";

import { useMemo, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowUpRight } from "lucide-react";
import { formatBytes, formatSeconds, formatShortDate } from "@/lib/client/format";
import {
  getOwnedStickersSnapshot,
  parseOwnedStickers,
  subscribeOwnedStickers,
} from "@/lib/client/sticker-store";
import { cn } from "@/lib/utils";

const RECENT_TILES = [
  { emoji: "😂", tile: "bg-butter" },
  { emoji: "🔥", tile: "bg-peach" },
  { emoji: "✨", tile: "bg-sage" },
] as const;

/**
 * Stickers this browser created (from localStorage). Backed by
 * `useSyncExternalStore` so the server snapshot is empty and the list appears
 * after hydration without a mismatch.
 */
export function RecentStickers() {
  const raw = useSyncExternalStore(subscribeOwnedStickers, getOwnedStickersSnapshot, () => "");
  const entries = useMemo(() => parseOwnedStickers(raw).slice(0, 6), [raw]);

  if (entries.length === 0) return null;

  return (
    <section aria-labelledby="recent-heading" className="mx-auto w-full max-w-6xl px-4 pt-12 pb-12 sm:px-6 sm:pt-16 sm:pb-16">
      <div className="flex flex-wrap items-end justify-between gap-x-6 gap-y-3">
        <div>
          <p className="label-mono flex items-center gap-2 text-[11px] font-bold text-ink-soft sm:text-xs">
            <span aria-hidden="true" className="size-2 bg-orange" />
            Saved in this browser
          </p>
          <h2 id="recent-heading" className="title-poster mt-2.5 text-[2rem] sm:text-[2.6rem]">
            Stickers you made here.
          </h2>
        </div>
        <p className="max-w-sm text-sm leading-relaxed text-ink-soft">
          No account needed: this list lives in this browser only. Open one to share it again or delete it.
        </p>
      </div>

      <ul className="mt-6 grid gap-3.5 sm:grid-cols-2 sm:gap-4 lg:grid-cols-3">
        {entries.map((entry, index) => (
          <li key={entry.id}>
            <Link
              href={`/export/${entry.id}`}
              className="group flex min-h-[72px] items-center justify-between gap-3 rounded-[1.1rem] border-[1.5px] border-ink bg-paper p-3 pr-3.5 shadow-ink-xs transition-[transform,box-shadow] hover:-translate-x-0.5 hover:-translate-y-0.5 hover:shadow-ink focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-cream focus-visible:outline-none"
            >
              <span className="flex min-w-0 items-center gap-3">
                <span
                  aria-hidden="true"
                  className={cn(
                    "grid size-12 shrink-0 place-items-center rounded-[0.85rem] border-[1.5px] border-ink text-xl",
                    RECENT_TILES[index % RECENT_TILES.length].tile,
                  )}
                >
                  {RECENT_TILES[index % RECENT_TILES.length].emoji}
                </span>
                <span className="min-w-0">
                  <span className="block truncate text-sm font-bold">{entry.label ?? "Sticker"}</span>
                  <span className="label-mono mt-1 block truncate text-[9.5px] leading-none font-bold text-ink-soft">
                    {formatShortDate(entry.createdAt)}
                    {entry.size ? ` · ${formatBytes(entry.size)}` : ""}
                    {entry.durationSeconds ? ` · ${formatSeconds(entry.durationSeconds)}` : ""}
                  </span>
                </span>
              </span>
              <span
                aria-hidden="true"
                className="grid size-8 shrink-0 place-items-center rounded-[0.55rem] border-[1.5px] border-ink bg-cream text-ink transition-colors group-hover:bg-orange"
              >
                <ArrowUpRight className="size-4" strokeWidth={2.4} />
              </span>
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
