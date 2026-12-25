import type { Metadata } from "next";
import { Suspense } from "react";
import { Loader2 } from "lucide-react";
import { EditorClient } from "@/components/editor/editor-client";
import { Card, CardContent } from "@/components/ui/card";
import { Progress } from "@/components/ui/progress";

export const metadata: Metadata = {
  title: "Converting",
  description: "Watch your clip turn into a WhatsApp-ready animated WebP sticker.",
};

export default function EditorPage({ params }: { params: Promise<{ id: string }> }) {
  return (
    <div className="mx-auto w-full max-w-3xl px-4 py-10 sm:px-6 sm:py-14">
      <Suspense fallback={<EditorFallback />}>
        <EditorLoader params={params} />
      </Suspense>
    </div>
  );
}

async function EditorLoader({ params }: { params: Promise<{ id: string }> }) {
  const { id } = await params;
  return <EditorClient key={id} conversionId={id} />;
}

function EditorFallback() {
  return (
    <Card>
      <CardContent className="flex flex-col gap-4">
        <div className="flex items-center gap-3">
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          <p className="font-bold">Loading your conversion…</p>
        </div>
        <Progress value={null} label="Loading conversion" />
      </CardContent>
    </Card>
  );
}
