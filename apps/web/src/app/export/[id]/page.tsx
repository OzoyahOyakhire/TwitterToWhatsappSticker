import type { Metadata } from "next";
import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import { PageCanvas } from "@/components/canvas";
import { ExportClient } from "@/components/export/export-client";
import { Card, CardContent } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "Send to WhatsApp",
  description: "Share your animated sticker through the system share sheet, or download the .webp to attach in WhatsApp.",
};

export default function ExportPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <Suspense fallback={<ExportFallback />}>
      <ExportLoader params={params} />
    </Suspense>
  );
}

async function ExportLoader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <ExportClient key={id} stickerId={id} />;
}

function ExportFallback() {
  return (
    <PageCanvas>
      <div className="mx-auto w-full max-w-5xl px-4 py-8 sm:px-6 sm:py-14">
        <div className="space-y-3">
          <span className="label-mono inline-flex items-center gap-2 text-[11px] font-bold text-ink-soft">
            <span aria-hidden="true" className="size-2 bg-orange" />
            Module 03 — Export
          </span>
          <h1 className="title-poster text-[2.5rem] sm:text-6xl">
            Send it to <span className="text-orange">WhatsApp.</span>
          </h1>
        </div>
        <Card className="mt-7 shadow-orange">
          <CardContent className="flex items-center gap-3 p-5 sm:p-6">
            <Loader2 className="size-5 shrink-0 animate-spin text-orange" aria-hidden="true" />
            <p className="text-sm font-bold sm:text-base">Loading your sticker…</p>
          </CardContent>
        </Card>
      </div>
    </PageCanvas>
  );
}
