import type { Metadata } from "next";
import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import { PageCanvas } from "@/components/canvas";
import { EditorClient } from "@/components/editor/editor-client";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";

export const metadata: Metadata = {
  title: "Converting",
  description: "Watch your clip turn into a WhatsApp-ready animated WebP sticker.",
};

export default function EditorPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <PageCanvas>
      <div className="mx-auto w-full max-w-3xl px-4 py-5 sm:px-6 sm:py-10">
        <Suspense fallback={<EditorFallback />}>
          <EditorLoader params={params} />
        </Suspense>
      </div>
    </PageCanvas>
  );
}

async function EditorLoader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EditorClient key={id} conversionId={id} />;
}

function EditorFallback() {
  return (
    <div className="space-y-4">
      <span aria-hidden="true" className="block h-11" />
      <Card className="shadow-orange">
        <CardContent className="p-5 sm:p-7">
          <span className="label-mono inline-flex items-center gap-2 text-[10.5px] font-bold text-ink">
            <span aria-hidden="true" className="size-2 shrink-0 bg-orange" />
            Module 02 — Editor
          </span>
          <p className="title-poster mt-4 text-[2.2rem] sm:text-[2.9rem]">
            Loading your <span className="text-orange">conversion.</span>
          </p>
          <div className="mt-4 flex items-center gap-2 text-sm font-bold">
            <Loader2 className="size-4 shrink-0 animate-spin text-orange" aria-hidden="true" />
            Checking on your job…
          </div>
          <Progress className="mt-3" value={null} label="Loading conversion" />
        </CardContent>
      </Card>
    </div>
  );
}
