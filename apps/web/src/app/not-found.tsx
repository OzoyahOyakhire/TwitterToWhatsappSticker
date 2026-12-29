import Link from "next/link";
import { Sticker } from "lucide-react";
import { PageCanvas } from "@/components/canvas";
import { ActionChip } from "@/components/ui/action-chip";
import { Button } from "@/components/ui/button";

export default function NotFound() {
  return (
    <PageCanvas>
      <section className="mx-auto flex w-full max-w-2xl flex-col items-start px-4 py-14 sm:px-6 sm:py-24">
        <p className="label-mono flex items-center gap-2 text-[11px] font-bold text-ink-soft sm:text-xs">
          <span aria-hidden="true" className="size-2 shrink-0 bg-orange" />
          Error 404
        </p>
        <span className="mt-5 grid size-14 -rotate-6 place-items-center rounded-[0.95rem] border-[1.5px] border-ink bg-peach shadow-ink-sm">
          <Sticker className="size-6" aria-hidden="true" />
        </span>
        <h1 className="title-poster mt-5 text-[2.6rem] text-balance min-[380px]:text-[3rem] sm:text-[4rem]">
          This page <span className="text-orange">peeled off.</span>
        </h1>
        <p className="mt-4 max-w-md text-pretty text-[15px] leading-relaxed text-ink-soft sm:text-base">
          The link may be wrong, or the sticker was deleted. Stickers only exist until someone removes them.
        </p>
        <Button asChild size="lg" className="mt-6 w-full justify-between sm:w-auto sm:justify-start sm:gap-6">
          <Link href="/">
            Make a sticker <ActionChip />
          </Link>
        </Button>
      </section>
    </PageCanvas>
  );
}
