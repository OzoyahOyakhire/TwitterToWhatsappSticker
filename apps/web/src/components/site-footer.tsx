import Link from "next/link";

export function SiteFooter() {
  return (
    <footer className="mt-20 border-t-2 border-ink bg-ink text-cream">
      <div className="mx-auto flex w-full max-w-6xl flex-col gap-6 px-4 py-10 sm:px-6 md:flex-row md:items-start md:justify-between">
        <div className="max-w-md space-y-2">
          <p className="text-lg font-black tracking-tight">Sticker Studio</p>
          <p className="text-sm leading-relaxed text-cream/75">
            Turns your own clips and GIFs into 512×512 animated WebP stickers. Sources and intermediates are deleted
            after 24 hours; finished stickers stick around until you delete them.
          </p>
        </div>
        <div className="flex flex-col gap-2 text-sm font-bold">
          <Link href="/#create" className="w-fit text-cream/90 underline-offset-4 hover:underline">
            Make a sticker
          </Link>
          <Link href="/#how-it-works" className="w-fit text-cream/90 underline-offset-4 hover:underline">
            How it works
          </Link>
          <Link href="/#privacy" className="w-fit text-cream/90 underline-offset-4 hover:underline">
            Limits &amp; privacy
          </Link>
        </div>
      </div>
      <div className="border-t border-cream/15">
        <div className="mx-auto w-full max-w-6xl px-4 py-5 text-xs leading-relaxed text-cream/60 sm:px-6">
          Not affiliated with WhatsApp or Meta. Browsers can&apos;t install stickers into WhatsApp or send messages for
          you — Sticker Studio opens your device&apos;s share sheet or hands you the .webp file to attach yourself.
        </div>
      </div>
    </footer>
  );
}
