import Link from "next/link";
import { FileUp, Link2, Scissors, Share2, ShieldCheck } from "lucide-react";
import { PageCanvas } from "@/components/canvas";
import { Composer } from "@/components/home/composer";
import { RecentStickers } from "@/components/home/recent-stickers";
import { ActionChip } from "@/components/ui/action-chip";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { cn } from "@/lib/utils";

const TRUST_POINTS = ["No account", "Auto-delete in 24 h", "Free"] as const;
const SPEC_STRIP = ["512 × 512 px", "≤ 500 KB", "≤ 10.0 sec"] as const;

const STEPS = [
  {
    number: "01",
    title: "Add an animation",
    body: "Upload an MP4, WebM, animated GIF or APNG up to 25 MB — or paste a public link when link extraction is enabled on this server.",
    icon: FileUp,
    tile: "bg-butter",
  },
  {
    number: "02",
    title: "We make it fit",
    body: "Your clip is trimmed to at most 10 seconds, center-cropped to 512×512 and encoded as animated WebP. Every result is checked against the 500 KB ceiling; if it can't fit, we say so instead of handing back a file WhatsApp will reject.",
    icon: Scissors,
    tile: "bg-sage",
  },
  {
    number: "03",
    title: "Send it to WhatsApp",
    body: "On supported phones the send button opens your system share sheet — choose WhatsApp, then the chat. Anywhere else, download the .webp and attach it in WhatsApp yourself.",
    icon: Share2,
    tile: "bg-peach",
  },
] as const;

const KICKER = "label-mono flex items-center gap-2 text-[11px] font-bold text-ink-soft sm:text-xs";

export default function HomePage() {
  return (
    <>
      {/* ---------------------------------------------------------------- HERO */}
      <PageCanvas>
        <section className="relative mx-auto grid w-full max-w-6xl items-center gap-9 px-4 pt-7 pb-12 sm:gap-11 sm:px-6 sm:pt-12 sm:pb-16 lg:grid-cols-[minmax(0,1.06fr)_minmax(0,0.94fr)] lg:gap-12 lg:pt-16 lg:pb-20">
          <div className="min-w-0">
            <p className={cn(KICKER, "text-ink-soft")}>
              <span aria-hidden="true" className="size-2 shrink-0 bg-orange" />
              Fig. 01 — WhatsApp sticker maker
            </p>
            <h1 className="title-poster mt-3.5 text-[2.55rem] text-ink min-[380px]:text-[3.05rem] sm:mt-4 sm:text-[3.8rem] lg:text-[4rem] xl:text-[4.5rem]">
              Small clips.
              <br />
              <span className="text-orange">Big reactions.</span>
            </h1>

            <ul className="mt-4 grid grid-cols-3 border-y-[1.5px] border-ink sm:mt-5">
              {SPEC_STRIP.map((spec, index) => (
                <li
                  key={spec}
                  className={cn(
                    "label-mono flex min-h-9 items-center px-2 text-[9.5px] font-bold text-ink min-[380px]:text-[10.5px] sm:px-3 sm:text-[11px]",
                    index === 0 && "pl-0",
                    index < SPEC_STRIP.length - 1 && "border-r border-ink/20",
                  )}
                >
                  {spec}
                </li>
              ))}
            </ul>

            <p className="mt-4 max-w-xl text-pretty text-[15px] leading-relaxed text-ink-soft sm:text-base lg:text-[17px]">
              Turn any MP4, WebM, GIF or APNG into a 512×512 animated sticker under 500 KB. Then send it straight to
              WhatsApp.
            </p>

            <ul className="mt-4 flex flex-wrap items-center gap-2">
              {TRUST_POINTS.map((point) => (
                <li
                  key={point}
                  className="label-mono inline-flex items-center gap-1.5 rounded-full border-[1.5px] border-ink bg-paper/80 px-2.5 py-1 text-[9.5px] font-bold text-ink sm:text-[10.5px]"
                >
                  <span aria-hidden="true" className="size-1.5 shrink-0 bg-orange" />
                  {point}
                </li>
              ))}
            </ul>

            <div className="mt-5 flex flex-wrap items-center gap-x-4 gap-y-2 sm:mt-6">
              <div className="flex items-center gap-2.5" aria-hidden="true">
                <span className="grid size-11 -rotate-6 animate-float place-items-center rounded-[0.85rem] border-[1.5px] border-ink bg-butter text-xl shadow-ink-sm">
                  😂
                </span>
                <span className="grid size-12 rotate-2 animate-float-slow place-items-center rounded-[0.9rem] border-[1.5px] border-ink bg-peach text-2xl shadow-ink-sm [animation-delay:-1.8s]">
                  🔥
                </span>
                <span className="grid size-11 rotate-6 animate-float place-items-center rounded-[0.85rem] border-[1.5px] border-ink bg-sage text-xl shadow-ink-sm [animation-delay:-3s]">
                  ✨
                </span>
              </div>
              <span className="label-mono text-[9.5px] font-bold text-ink-soft sm:text-[10.5px]">
                512×512 · animated WebP
              </span>
            </div>
          </div>

          <div id="create" className="min-w-0 scroll-mt-24">
            <Composer />
          </div>
        </section>
      </PageCanvas>

      {/* --------------------------------------------------------- HOW IT WORKS */}
      <section id="how-it-works" aria-labelledby="how-heading" className="scroll-mt-24">
        <div className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <div className="max-w-3xl">
            <p className={KICKER}>
              <span aria-hidden="true" className="size-2 shrink-0 bg-orange" />
              How it works
            </p>
            <h2 id="how-heading" className="title-poster mt-3 text-balance text-[2.15rem] sm:text-[3rem]">
              From camera roll to chat bubble.
            </h2>
            <p className="mt-3 max-w-2xl text-pretty text-[15px] leading-relaxed text-ink-soft sm:text-base">
              No timeline, no keyframes. Pick a clip, let the worker do the math, then share it the way your phone
              allows.
            </p>
          </div>

          <ol className="mt-8 grid gap-4 sm:mt-10 sm:gap-5 md:grid-cols-3">
            {STEPS.map((step) => (
              <li key={step.number} className="h-full">
                <article className="flex h-full flex-col rounded-[1.3rem] border-[1.5px] border-ink bg-paper p-5 shadow-ink-sm sm:p-6">
                  <div className="flex items-center justify-between gap-3">
                    <span
                      className={cn(
                        "grid size-11 place-items-center rounded-[0.8rem] border-[1.5px] border-ink font-mono text-[13px] font-bold shadow-ink-xs",
                        step.tile,
                      )}
                    >
                      {step.number}
                    </span>
                    <span className="grid size-9 place-items-center rounded-[0.7rem] border border-ink/15 bg-cream text-ink-soft">
                      <step.icon className="size-4" aria-hidden="true" />
                    </span>
                  </div>
                  <h3 className="title-poster mt-5 text-[1.55rem] sm:text-[1.7rem]">{step.title}</h3>
                  <p className="mt-2.5 text-sm leading-relaxed text-ink-soft sm:text-[15px]">{step.body}</p>
                </article>
              </li>
            ))}
          </ol>
        </div>
      </section>

      {/* ----------------------------------------------------- LIMITS & PRIVACY */}
      <section
        id="privacy"
        aria-labelledby="privacy-heading"
        className="scroll-mt-24 border-y border-ink/10 bg-paper/50"
      >
        <div className="mx-auto w-full max-w-6xl px-4 py-14 sm:px-6 sm:py-20">
          <div className="max-w-4xl">
            <p className={KICKER}>
              <span aria-hidden="true" className="size-2 shrink-0 bg-orange" />
              Limits &amp; privacy
            </p>
            <h2 id="privacy-heading" className="title-poster mt-3 text-balance text-[2.05rem] sm:text-[2.9rem]">
              What fits, what happens to your files, and what a website{" "}
              <span className="text-orange">can&apos;t do.</span>
            </h2>
          </div>

          <div className="mt-8 grid gap-4 sm:mt-10 sm:gap-5 lg:grid-cols-3">
            <Card className="h-full shadow-ink-sm">
              <CardHeader>
                <span className="mb-2 grid size-11 place-items-center rounded-[0.8rem] border-[1.5px] border-ink bg-butter shadow-ink-xs">
                  <Scissors className="size-5" aria-hidden="true" />
                </span>
                <CardTitle>What fits</CardTitle>
                <CardDescription>The sticker rules WhatsApp enforces.</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-3 text-sm leading-relaxed text-ink-soft sm:text-[15px]">
                  <li className="flex gap-2.5">
                    <span aria-hidden="true" className="mt-[7px] size-1.5 shrink-0 bg-orange" />
                    <span>
                      <strong className="font-bold text-ink">Sticker:</strong> 512×512 animated WebP, 500 KB or less,
                      10 seconds or less, looping forever.
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <span aria-hidden="true" className="mt-[7px] size-1.5 shrink-0 bg-orange" />
                    <span>
                      <strong className="font-bold text-ink">Sources:</strong> MP4, WebM, animated GIF or APNG up to 25
                      MB and 3 minutes. Clips are trimmed to the length you pick (up to 10 s).
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <span aria-hidden="true" className="mt-[7px] size-1.5 shrink-0 bg-orange" />
                    <span>
                      <strong className="font-bold text-ink">Won&apos;t work:</strong> still images, audio-only files, or
                      anything that can&apos;t be squeezed under 500 KB.
                    </span>
                  </li>
                </ul>
              </CardContent>
            </Card>

            <Card className="h-full shadow-ink-sm">
              <CardHeader>
                <span className="mb-2 grid size-11 place-items-center rounded-[0.8rem] border-[1.5px] border-ink bg-sage shadow-ink-xs">
                  <ShieldCheck className="size-5" aria-hidden="true" />
                </span>
                <CardTitle>What happens to your files</CardTitle>
                <CardDescription>Short-lived sources, persistent stickers, no account.</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-3 text-sm leading-relaxed text-ink-soft sm:text-[15px]">
                  <li className="flex gap-2.5">
                    <span aria-hidden="true" className="mt-[7px] size-1.5 shrink-0 bg-orange" />
                    <span>
                      <strong className="font-bold text-ink">Temporary:</strong> uploads, extracted media and
                      intermediates are deleted after about 24 hours; abandoned jobs expire too.
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <span aria-hidden="true" className="mt-[7px] size-1.5 shrink-0 bg-orange" />
                    <span>
                      <strong className="font-bold text-ink">Private by default:</strong> files sit in a private bucket
                      and are only served through short-lived signed links.
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <span aria-hidden="true" className="mt-[7px] size-1.5 shrink-0 bg-orange" />
                    <span>
                      <strong className="font-bold text-ink">Stickers stay</strong> until you delete them from their
                      export page. The delete key is issued once and kept in your browser, so anyone with the link can
                      view a sticker but only you can remove it.
                    </span>
                  </li>
                </ul>
              </CardContent>
            </Card>

            <Card className="h-full border-ink bg-ink text-paper shadow-orange">
              <CardHeader>
                <span className="mb-2 grid size-11 place-items-center rounded-[0.8rem] border-[1.5px] border-ink bg-orange text-ink shadow-ink-xs">
                  <Link2 className="size-5" aria-hidden="true" />
                </span>
                <CardTitle className="text-paper">Straight talk about WhatsApp</CardTitle>
                <CardDescription className="text-paper/70">
                  Why &ldquo;Send to WhatsApp&rdquo; opens a share sheet instead of firing off a message.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-sm leading-relaxed text-paper/80 sm:text-[15px]">
                  A website can&apos;t attach a file to a WhatsApp chat, send a message from your number, or install a
                  sticker into your sticker tray. Sticker Studio uses your device&apos;s share sheet — you pick WhatsApp
                  and the contact — or hands you the .webp to attach in the app. On some phones it arrives as an image
                  or file rather than a ready-made sticker. True one-tap sticker-pack installation needs a native app.
                </p>
                <Button asChild variant="secondary" size="sm" className="mt-5 w-full justify-between sm:w-auto">
                  <Link href="/#create">
                    Try it with a clip <ActionChip />
                  </Link>
                </Button>
              </CardContent>
            </Card>
          </div>
        </div>
      </section>

      <RecentStickers />
    </>
  );
}
