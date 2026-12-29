import type { MetadataRoute } from "next";

/**
 * PWA manifest: makes the app installable with an icon and standalone shell.
 * It does not add any WhatsApp capability (that still needs the share sheet or
 * a native wrapper).
 */
export default function manifest(): MetadataRoute.Manifest {
  return {
    name: "Sticker Studio — WhatsApp sticker maker",
    short_name: "Stickers",
    description: "Turn clips and GIFs into 512×512 animated WebP stickers for WhatsApp.",
    start_url: "/",
    scope: "/",
    display: "standalone",
    background_color: "#f4efe5",
    theme_color: "#f4efe5",
    categories: ["photo", "utilities"],
    icons: [
      { src: "/icons/icon-192.png", sizes: "192x192", type: "image/png", purpose: "any" },
      { src: "/icons/icon-512.png", sizes: "512x512", type: "image/png", purpose: "any" },
      { src: "/icons/icon-maskable-512.png", sizes: "512x512", type: "image/png", purpose: "maskable" },
    ],
  };
}
