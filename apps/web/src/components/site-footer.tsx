import Link from "next/link";

const FOOTER_LINKS = [
  { href: "/#create", label: "Make a sticker" },
  { href: "/#how-it-works", label: "How it works" },
  { href: "/#privacy", label: "Limits & privacy" },
] as const;

export function SiteFooter() {
  return (
    <footer className="relative overflow-hidden bg-ink text-paper">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-8 px-4 pt-12 pb-8 sm:px-6 md:flex-row md:items-start md:justify-between">
        <div className="max-w-md space-y-3">
          <p className="title-poster text-[1.85rem] text-paper">
            Sticker Studio<span className="text-orange">.</span>
          </p>
          <p className="text-sm leading-relaxed text-paper/70">
            Turns your own clips and GIFs into 512×512 animated WebP stickers. Sources and intermediates are deleted
            after 24 hours; finished stickers stick around until you delete them.
          </p>
        </div>
        <nav aria-label="Footer" className="flex flex-col items-start text-sm font-semibold md:items-end">
          {FOOTER_LINKS.map((link) => (
            <Link
              key={link.href}
              href={link.href}
              className="inline-flex min-h-11 items-center gap-2 text-paper/85 transition-colors hover:text-orange focus-visible:rounded focus-visible:ring-2 focus-visible:ring-orange focus-visible:outline-none"
            >
              {link.href === "/#create" ? <span aria-hidden="true" className="size-1.5 bg-orange" /> : null}
              {link.label}
            </Link>
          ))}
        </nav>
      </div>
      <div className="border-t border-paper/15 pb-[env(safe-area-inset-bottom)]">
        <div className="mx-auto flex w-full max-w-6xl flex-col gap-2.5 px-4 py-5 sm:flex-row sm:items-start sm:justify-between sm:gap-8 sm:px-6">
          <p className="label-mono shrink-0 text-[10px] font-bold text-paper/60">
            Fig. 01 · 512 × 512 · ≤ 500 KB · ≤ 10 s
          </p>
          <p className="max-w-2xl text-xs leading-relaxed text-paper/60">
            Not affiliated with WhatsApp or Meta. Browsers can&apos;t install stickers into WhatsApp or send messages
            for you — Sticker Studio opens your device&apos;s share sheet or hands you the .webp file to attach yourself.
          </p>
        </div>
      </div>
    </footer>
  );
}
