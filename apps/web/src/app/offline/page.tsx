import type { Metadata } from "next";
import Link from "next/link";
import { WifiOff } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export const metadata: Metadata = {
  title: "You're offline",
  description: "Sticker Studio needs a connection to convert and export stickers.",
};

export default function OfflinePage() {
  return (
    <section className="mx-auto flex w-full max-w-xl flex-col items-center px-4 py-20 text-center sm:px-6">
      <div className="mb-6 flex size-16 items-center justify-center rounded-2xl border-2 border-ink bg-sun shadow-pop">
        <WifiOff className="size-7" aria-hidden="true" />
      </div>
      <Card className="w-full text-left">
        <CardHeader>
          <CardTitle>You&apos;re offline</CardTitle>
          <CardDescription>
            Sticker Studio is a web app: converting clips and loading stickers needs a connection. The installed shell
            works offline, but your stickers live on the server until you delete them.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="primary">
            <Link href="/">Try again</Link>
          </Button>
        </CardContent>
      </Card>
    </section>
  );
}
