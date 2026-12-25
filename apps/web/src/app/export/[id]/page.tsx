import type { Metadata } from "next";
import { Suspense } from "react";
import { Loader2 } from "lucide-react";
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
    <div className="mx-auto w-full max-w-4xl px-4 py-16 sm:px-6">
      <Card>
        <CardContent className="flex items-center gap-3">
          <Loader2 className="size-5 animate-spin" aria-hidden="true" />
          <p className="font-bold">Loading your sticker…</p>
        </CardContent>
      </Card>
    </div>
  );
}
