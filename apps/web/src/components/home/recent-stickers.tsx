"use client";

import { useMemo, useSyncExternalStore } from "react";
import Link from "next/link";
import { ArrowRight, Clock } from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { formatBytes, formatSeconds, formatShortDate } from "@/lib/client/format";
import {
  getOwnedStickersSnapshot,
  parseOwnedStickers,
  subscribeOwnedStickers,
} from "@/lib/client/sticker-store";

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
    <section aria-labelledby="recent-heading" className="mx-auto w-full max-w-6xl px-4 pb-4 sm:px-6">
      <div className="flex flex-wrap items-end justify-between gap-3">
        <div>
          <Badge variant="paper" className="mb-3">
            <Clock aria-hidden="true" /> Saved in this browser
          </Badge>
          <h2 id="recent-heading" className="text-2xl font-black tracking-tight sm:text-3xl">
            Stickers you made here
          </h2>
        </div>
        <p className="max-w-sm text-sm text-ink-soft">
          No account needed: this list lives in this browser only. Open one to share it again or delete it.
        </p>
      </div>
      <ul className="mt-6 grid gap-4 sm:grid-cols-2 lg:grid-cols-3">
        {entries.map((entry) => (
          <li key={entry.id}>
            <Link
              href={`/export/${entry.id}`}
              className="group flex items-center justify-between gap-4 rounded-3xl border-2 border-ink bg-paper p-4 shadow-pop-sm transition-[transform,box-shadow] hover:-translate-y-0.5 hover:shadow-pop focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-cream"
            >
              <span className="flex min-w-0 items-center gap-3">
                <img
                  src="/icons/icon-192.png"
                  alt=""
                  width={44}
                  height={44}
                  className="size-11 shrink-0 rounded-2xl border-2 border-ink"
                />
                <span className="min-w-0">
                  <span className="block truncate text-sm font-extrabold">{entry.label ?? "Sticker"}</span>
                  <span className="block text-xs font-bold text-ink-soft">
                    {formatShortDate(entry.createdAt)}
                    {entry.size ? ` · ${formatBytes(entry.size)}` : ""}
                    {entry.durationSeconds ? ` · ${formatSeconds(entry.durationSeconds)}` : ""}
                  </span>
                </span>
              </span>
              <ArrowRight className="size-4 shrink-0 transition-transform group-hover:translate-x-0.5" aria-hidden="true" />
            </Link>
          </li>
        ))}
      </ul>
    </section>
  );
}
