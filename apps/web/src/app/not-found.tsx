import Link from "next/link";
import { Sticker } from "lucide-react";
import { Button } from "@/components/ui/button";
import { Card, CardContent, CardDescription, CardHeader, CardTitle } from "@/components/ui/card";

export default function NotFound() {
  return (
    <section className="mx-auto flex w-full max-w-xl flex-col items-center px-4 py-20 text-center sm:px-6">
      <div className="mb-6 flex size-16 items-center justify-center rounded-2xl border-2 border-ink bg-coral shadow-pop">
        <Sticker className="size-7" aria-hidden="true" />
      </div>
      <Card className="w-full text-left">
        <CardHeader>
          <CardTitle>This page peeled off</CardTitle>
          <CardDescription>
            The link may be wrong, or the sticker was deleted. Stickers only exist until someone removes them.
          </CardDescription>
        </CardHeader>
        <CardContent>
          <Button asChild variant="primary">
            <Link href="/">Make a sticker</Link>
          </Button>
        </CardContent>
      </Card>
    </section>
  );
}
