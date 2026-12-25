import Link from "next/link";
import {
  ArrowRight,
  Check,
  FileUp,
  Link2,
  Scissors,
  Share2,
  ShieldCheck,
  Sparkles,
  Trash2,
} from "lucide-react";
import { Badge } from "@/components/ui/badge";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";
import { Composer } from "@/components/home/composer";
import { RecentStickers } from "@/components/home/recent-stickers";

const TRUST_POINTS = ["No account needed", "Sources auto-delete in 24 h", "Free to use"] as const;

const STEPS = [
  {
    number: "01",
    title: "Add an animation",
    body: "Upload an MP4, WebM, animated GIF or APNG up to 25 MB — or paste a public link when link extraction is enabled on this server.",
    icon: FileUp,
    tile: "bg-coral",
  },
  {
    number: "02",
    title: "We make it fit",
    body: "Your clip is trimmed to at most 10 seconds, center-cropped to 512×512 and encoded as animated WebP. Every result is checked against the 500 KB ceiling; if it can't fit, we say so instead of handing back a file WhatsApp will reject.",
    icon: Scissors,
    tile: "bg-lime",
  },
  {
    number: "03",
    title: "Send it to WhatsApp",
    body: "On supported phones the send button opens your system share sheet — choose WhatsApp, then the chat. Anywhere else, download the .webp and attach it in WhatsApp yourself.",
    icon: Share2,
    tile: "bg-sky",
  },
] as const;

export default function HomePage() {
  return (
    <>
      <section className="relative overflow-hidden">
        <div
          aria-hidden="true"
          className="pointer-events-none absolute inset-0 bg-dots opacity-45 [mask-image:linear-gradient(to_bottom,black,transparent_75%)]"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute -top-28 -right-24 size-80 rounded-full border-2 border-ink bg-lime/70"
        />
        <div
          aria-hidden="true"
          className="pointer-events-none absolute top-72 -left-24 size-44 rotate-12 rounded-[2.5rem] border-2 border-ink bg-sky/70"
        />
        <div className="relative mx-auto grid w-full max-w-6xl items-start gap-10 px-4 pt-12 pb-16 sm:px-6 lg:grid-cols-[minmax(0,1fr)_minmax(0,520px)] lg:gap-14 lg:pt-16">
          <div className="space-y-6">
            <div className="flex flex-wrap items-center gap-2">
              <Badge variant="ink">Animated WebP</Badge>
              <Badge variant="lime">512×512 · under 500 KB</Badge>
              <Badge variant="paper">Up to 10 seconds</Badge>
            </div>
            <h1 className="text-balance text-4xl leading-[1.04] font-black tracking-tight sm:text-5xl lg:text-[3.6rem]">
              Turn any clip into a{" "}
              <span className="inline-block -rotate-1 rounded-2xl border-2 border-ink bg-lime px-2 pt-0.5 pb-1 shadow-pop-sm">
                WhatsApp sticker.
              </span>
            </h1>
            <p className="max-w-xl text-pretty text-lg leading-relaxed text-ink-soft">
              Drop in an MP4, WebM, GIF or animated PNG. Sticker Studio squares it, trims it and squeezes it under
              WhatsApp&apos;s 500 KB limit — then hands it to your phone&apos;s share sheet, or gives you the .webp to
              send yourself.
            </p>

            <ul className="flex flex-wrap gap-x-5 gap-y-2 text-sm font-bold">
              {TRUST_POINTS.map((point) => (
                <li key={point} className="inline-flex items-center gap-1.5">
                  <span className="flex size-5 items-center justify-center rounded-full border-2 border-ink bg-paper">
                    <Check className="size-3" aria-hidden="true" />
                  </span>
                  {point}
                </li>
              ))}
            </ul>

            <div className="flex flex-wrap items-center gap-3 pt-1">
              <Button asChild variant="secondary">
                <Link href="#how-it-works">
                  See how it works <ArrowRight aria-hidden="true" />
                </Link>
              </Button>
              <span className="inline-flex items-center gap-1.5 text-sm font-bold text-ink-soft">
                <Sparkles className="size-4" aria-hidden="true" />
                Ready in a few seconds
              </span>
            </div>

            <div aria-hidden="true" className="flex items-end gap-4 pt-4">
              <span className="flex size-16 -rotate-6 animate-float items-center justify-center rounded-2xl border-2 border-ink bg-sun text-3xl shadow-pop">
                😂
              </span>
              <span className="flex size-20 rotate-3 animate-float-slow items-center justify-center rounded-3xl border-2 border-ink bg-coral text-4xl shadow-pop">
                🔥
              </span>
              <span className="flex size-16 -rotate-3 animate-float items-center justify-center rounded-2xl border-2 border-ink bg-sky text-3xl shadow-pop">
                ✨
              </span>
              <span className="hidden rounded-2xl border-2 border-dashed border-ink px-3 py-2 text-xs font-extrabold tracking-wide text-ink-soft uppercase sm:inline-block">
                Your clip here
              </span>
            </div>
          </div>

          <div id="create" className="scroll-mt-24">
            <Composer />
          </div>
        </div>
      </section>

      <section id="how-it-works" aria-labelledby="how-heading" className="scroll-mt-24 border-t-2 border-ink bg-paper/70">
        <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6">
          <div className="max-w-2xl space-y-3">
            <Badge variant="sun">Three steps</Badge>
            <h2 id="how-heading" className="text-balance text-3xl font-black tracking-tight sm:text-4xl">
              From camera roll to chat bubble
            </h2>
            <p className="text-pretty text-base leading-relaxed text-ink-soft sm:text-lg">
              No timeline, no keyframes. Pick a clip, let the worker do the math, then share it the way your phone
              allows.
            </p>
          </div>

          <ol className="mt-10 grid gap-6 md:grid-cols-3">
            {STEPS.map((step) => (
              <li key={step.number} className="h-full">
                <Card className="flex h-full flex-col shadow-pop">
                  <CardHeader>
                    <div className="mb-2 flex items-center justify-between gap-3">
                      <span
                        className={`flex size-12 items-center justify-center rounded-2xl border-2 border-ink ${step.tile} shadow-pop-sm`}
                      >
                        <step.icon className="size-5" aria-hidden="true" />
                      </span>
                      <span className="font-mono text-sm font-bold text-ink-soft">{step.number}</span>
                    </div>
                    <CardTitle>{step.title}</CardTitle>
                  </CardHeader>
                  <CardContent>
                    <p className="text-sm leading-relaxed text-ink-soft sm:text-base">{step.body}</p>
                  </CardContent>
                </Card>
              </li>
            ))}
          </ol>
        </div>
      </section>

      <section id="privacy" aria-labelledby="privacy-heading" className="scroll-mt-24">
        <div className="mx-auto w-full max-w-6xl px-4 py-16 sm:px-6">
          <div className="max-w-2xl space-y-3">
            <Badge variant="ink">Limits &amp; privacy</Badge>
            <h2 id="privacy-heading" className="text-balance text-3xl font-black tracking-tight sm:text-4xl">
              What fits, what happens to your files, and what a website can&apos;t do
            </h2>
          </div>

          <div className="mt-10 grid gap-6 lg:grid-cols-3">
            <Card className="shadow-pop">
              <CardHeader>
                <div className="mb-2 flex size-12 items-center justify-center rounded-2xl border-2 border-ink bg-lime shadow-pop-sm">
                  <Scissors className="size-5" aria-hidden="true" />
                </div>
                <CardTitle>What fits</CardTitle>
                <CardDescription>The sticker rules WhatsApp enforces.</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-3 text-sm leading-relaxed text-ink-soft sm:text-base">
                  <li className="flex gap-2.5">
                    <Check className="mt-1 size-4 shrink-0" aria-hidden="true" />
                    <span>
                      <strong className="font-bold text-ink">Sticker:</strong> 512×512 animated WebP, 500 KB or less,
                      10 seconds or less, looping forever.
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <Check className="mt-1 size-4 shrink-0" aria-hidden="true" />
                    <span>
                      <strong className="font-bold text-ink">Sources:</strong> MP4, WebM, animated GIF or APNG up to 25
                      MB and 3 minutes. Clips are trimmed to the length you pick (up to 10 s).
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <Check className="mt-1 size-4 shrink-0" aria-hidden="true" />
                    <span>
                      <strong className="font-bold text-ink">Won&apos;t work:</strong> still images, audio-only files, or
                      anything that can&apos;t be squeezed under 500 KB.
                    </span>
                  </li>
                </ul>
              </CardContent>
            </Card>

            <Card className="shadow-pop">
              <CardHeader>
                <div className="mb-2 flex size-12 items-center justify-center rounded-2xl border-2 border-ink bg-sky shadow-pop-sm">
                  <ShieldCheck className="size-5" aria-hidden="true" />
                </div>
                <CardTitle>What happens to your files</CardTitle>
                <CardDescription>Short-lived sources, persistent stickers, no account.</CardDescription>
              </CardHeader>
              <CardContent>
                <ul className="space-y-3 text-sm leading-relaxed text-ink-soft sm:text-base">
                  <li className="flex gap-2.5">
                    <Trash2 className="mt-1 size-4 shrink-0" aria-hidden="true" />
                    <span>
                      <strong className="font-bold text-ink">Temporary:</strong> uploads, extracted media and
                      intermediates are deleted after about 24 hours; abandoned jobs expire too.
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <ShieldCheck className="mt-1 size-4 shrink-0" aria-hidden="true" />
                    <span>
                      <strong className="font-bold text-ink">Private by default:</strong> files sit in a private bucket
                      and are only served through short-lived signed links.
                    </span>
                  </li>
                  <li className="flex gap-2.5">
                    <Check className="mt-1 size-4 shrink-0" aria-hidden="true" />
                    <span>
                      <strong className="font-bold text-ink">Stickers stay</strong> until you delete them from their
                      export page. The delete key is issued once and kept in your browser, so anyone with the link can
                      view a sticker but only you can remove it.
                    </span>
                  </li>
                </ul>
              </CardContent>
            </Card>

            <Card className="bg-ink text-cream shadow-pop-lg">
              <CardHeader>
                <div className="mb-2 flex size-12 items-center justify-center rounded-2xl border-2 border-ink bg-lime shadow-pop-sm">
                  <Link2 className="size-5 text-ink" aria-hidden="true" />
                </div>
                <CardTitle className="text-cream">Straight talk about WhatsApp</CardTitle>
                <CardDescription className="text-cream/75">
                  Why &ldquo;Send to WhatsApp&rdquo; opens a share sheet instead of firing off a message.
                </CardDescription>
              </CardHeader>
              <CardContent>
                <p className="text-sm leading-relaxed text-cream/85 sm:text-base">
                  A website can&apos;t attach a file to a WhatsApp chat, send a message from your number, or install a
                  sticker into your sticker tray. Sticker Studio uses your device&apos;s share sheet — you pick WhatsApp
                  and the contact — or hands you the .webp to attach in the app. On some phones it arrives as an image
                  or file rather than a ready-made sticker. True one-tap sticker-pack installation needs a native app.
                </p>
                <Button asChild variant="primary" size="sm" className="mt-5">
                  <Link href="/#create">
                    Try it with a clip <ArrowRight aria-hidden="true" />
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
