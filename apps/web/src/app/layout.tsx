import type { Metadata, Viewport } from "next";
import { PwaRegister } from "@/components/pwa-register";
import { SiteFooter } from "@/components/site-footer";
import { SiteHeader } from "@/components/site-header";
import "./globals.css";

export const metadata: Metadata = {
  title: {
    default: "Sticker Studio — turn clips into WhatsApp stickers",
    template: "%s · Sticker Studio",
  },
  description:
    "Turn MP4, WebM, animated GIF or APNG clips into 512×512 animated WebP stickers under 500 KB, then share them from your phone or download the file for WhatsApp.",
  applicationName: "Sticker Studio",
  appleWebApp: {
    capable: true,
    title: "Sticker Studio",
    statusBarStyle: "default",
  },
  icons: {
    icon: [{ url: "/icons/icon-192.png", sizes: "192x192", type: "image/png" }],
    apple: [{ url: "/icons/apple-touch-icon.png", sizes: "180x180", type: "image/png" }],
  },
};

export const viewport: Viewport = {
  themeColor: "#f6f3e7",
  width: "device-width",
  initialScale: 1,
  viewportFit: "cover",
};

export default function RootLayout({ children }: LayoutProps<"/">) {
  return (
    // Browser extensions (Grammarly, password managers, …) add attributes and
    // nodes to <html>/<body> before React hydrates. Without these two markers
    // React reports a hydration mismatch in dev (and Next shows an error badge);
    // the app itself is rendered by our own components below.
    <html lang="en" suppressHydrationWarning>
      <body className="flex min-h-dvh flex-col bg-cream text-ink antialiased" suppressHydrationWarning>
        <a
          href="#main"
          className="sr-only focus:not-sr-only focus:fixed focus:top-3 focus:left-3 focus:z-50 focus:rounded-full focus:border-2 focus:border-ink focus:bg-lime focus:px-4 focus:py-2 focus:font-bold focus:shadow-pop"
        >
          Skip to content
        </a>
        <SiteHeader />
        <main id="main" className="flex-1">
          {children}
        </main>
        <SiteFooter />
        <PwaRegister />
      </body>
    </html>
  );
}
