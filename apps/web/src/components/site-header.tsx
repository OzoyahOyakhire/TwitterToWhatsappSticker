import Link from "next/link";
import { ArrowUpRight } from "lucide-react";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b border-ink/15 bg-cream/90 pt-[env(safe-area-inset-top)] backdrop-blur-md supports-[backdrop-filter]:bg-cream/80">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-3 px-4 sm:px-6">
        <Link
          href="/"
          aria-label="Sticker Studio — home"
          className="group flex min-h-11 items-center gap-2.5 rounded-xl focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-cream focus-visible:outline-none"
        >
          <span
            aria-hidden="true"
            className="grid size-9 shrink-0 place-items-center rounded-[0.6rem] bg-ink text-orange transition-transform duration-200 group-hover:-rotate-6"
          >
            <svg
              viewBox="0 0 24 24"
              className="size-5"
              fill="none"
              stroke="currentColor"
              strokeWidth="2.8"
              strokeLinecap="round"
              aria-hidden="true"
            >
              <path d="M12 3.5v17M4.6 7.6l14.8 8.8M19.4 7.6 4.6 16.4" />
            </svg>
          </span>
          <span className="text-[1.02rem] font-extrabold tracking-[-0.03em] whitespace-nowrap">Sticker Studio</span>
        </Link>

        <nav aria-label="Main" className="flex items-center gap-0.5">
          <Link
            href="/#how-it-works"
            className="hidden min-h-11 items-center rounded-full px-3 text-sm font-semibold text-ink-soft transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-ink focus-visible:outline-none md:inline-flex"
          >
            How it works
          </Link>
          <Link
            href="/#privacy"
            className="hidden min-h-11 items-center rounded-full px-3 text-sm font-semibold text-ink-soft transition-colors hover:text-ink focus-visible:ring-2 focus-visible:ring-ink focus-visible:outline-none md:inline-flex"
          >
            Limits &amp; privacy
          </Link>
          <Link
            href="/#create"
            className="ml-1 inline-flex h-11 items-center gap-2 rounded-full border-[1.5px] border-ink bg-paper pr-1 pl-3.5 text-sm font-bold shadow-[0_3px_8px_-4px_rgba(60,48,28,0.35)] transition-transform hover:-translate-y-0.5 active:translate-y-0 focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-cream focus-visible:outline-none min-[390px]:pl-4"
          >
            <span className="min-[390px]:hidden">Make</span>
            <span className="hidden min-[390px]:inline">Make a sticker</span>
            <span
              aria-hidden="true"
              className="grid h-8 w-9 place-items-center rounded-[0.55rem] bg-orange text-ink"
            >
              <ArrowUpRight className="size-4" strokeWidth={2.4} />
            </span>
          </Link>
        </nav>
      </div>
    </header>
  );
}
