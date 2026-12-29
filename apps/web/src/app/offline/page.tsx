import type { Metadata } from "next";
import Link from "next/link";
import { WifiOff } from "lucide-react";
import { PageCanvas } from "@/components/canvas";
import { ActionChip } from "@/components/ui/action-chip";
import { Button } from "@/components/ui/button";

export const metadata: Metadata = {
  title: "You're offline",
  description: "Sticker Studio needs a connection to convert and export stickers.",
};

export default function OfflinePage() {
  return (
    <PageCanvas>
      <section className="mx-auto flex w-full max-w-2xl flex-col items-start px-4 py-14 sm:px-6 sm:py-24">
        <p className="label-mono flex items-center gap-2 text-[11px] font-bold text-ink-soft sm:text-xs">
          <span aria-hidden="true" className="size-2 shrink-0 bg-orange" />
          No connection
        </p>
        <span className="mt-5 grid size-14 -rotate-6 place-items-center rounded-[0.95rem] border-[1.5px] border-ink bg-butter shadow-ink-sm">
          <WifiOff className="size-6" aria-hidden="true" />
        </span>
        <h1 className="title-poster mt-5 text-[2.6rem] text-balance min-[380px]:text-[3rem] sm:text-[4rem]">
          You&apos;re <span className="text-orange">offline.</span>
        </h1>
        <p className="mt-4 max-w-md text-pretty text-[15px] leading-relaxed text-ink-soft sm:text-base">
          Sticker Studio is a web app: converting clips and loading stickers needs a connection. The installed shell
          works offline, but your stickers live on the server until you delete them.
        </p>
        <Button asChild size="lg" className="mt-6 w-full justify-between sm:w-auto sm:justify-start sm:gap-6">
          <Link href="/">
            Try again <ActionChip />
          </Link>
        </Button>
      </section>
    </PageCanvas>
  );
}
