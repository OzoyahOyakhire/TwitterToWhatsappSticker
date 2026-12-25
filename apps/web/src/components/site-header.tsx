import Link from "next/link";

export function SiteHeader() {
  return (
    <header className="sticky top-0 z-40 border-b-2 border-ink bg-cream/90 backdrop-blur-sm supports-[backdrop-filter]:bg-cream/75">
      <div className="mx-auto flex h-16 w-full max-w-6xl items-center justify-between gap-4 px-4 sm:px-6">
        <Link
          href="/"
          className="group flex items-center gap-2.5 rounded-full focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-cream"
        >
          <img
            src="/icons/icon-192.png"
            alt=""
            width={36}
            height={36}
            className="size-9 rounded-xl border-2 border-ink shadow-pop-sm transition-transform group-hover:-rotate-6"
          />
          <span className="text-lg font-black tracking-tight">Sticker Studio</span>
        </Link>
        <nav aria-label="Main" className="flex items-center gap-1 text-sm font-bold">
          <Link
            href="/#how-it-works"
            className="rounded-full px-3 py-2 text-ink-soft transition-colors hover:bg-ink/5 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink"
          >
            How it works
          </Link>
          <Link
            href="/#privacy"
            className="hidden rounded-full px-3 py-2 text-ink-soft transition-colors hover:bg-ink/5 hover:text-ink focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink sm:inline-flex"
          >
            Limits &amp; privacy
          </Link>
          <Link
            href="/#create"
            className="ml-1 inline-flex h-10 items-center rounded-full border-2 border-ink bg-lime px-4 font-bold shadow-pop-sm transition-transform hover:-translate-y-0.5 active:translate-y-0 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ink focus-visible:ring-offset-2 focus-visible:ring-offset-cream"
          >
            Make a sticker
          </Link>
        </nav>
      </div>
    </header>
  );
}
