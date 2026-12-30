import { stickerDownloadUrl } from "./api";

export interface ShareOutcome {
  ok: boolean;
  message: string;
}

/** Web preview build: there is no app file storage, so hand back the remote URL. */
export async function prepareStickerFile(sticker: { id: string; url: string }): Promise<string> {
  return sticker.url;
}

/**
 * Web preview fallback for "Share or save": trigger a normal browser download
 * of the .webp. A real file share sheet only exists in the native app.
 */
export async function shareStickerFile(file: { id: string; localUri: string | null }): Promise<ShareOutcome> {
  if (typeof document === "undefined") {
    return { ok: false, message: "Sharing isn't available in this preview." };
  }
  try {
    const href = stickerDownloadUrl(file.id);
    const link = document.createElement("a");
    link.href = href;
    link.download = `whatsapp-sticker-${file.id.slice(0, 8)}.webp`;
    link.rel = "noopener";
    document.body.appendChild(link);
    link.click();
    link.remove();
    return {
      ok: true,
      message: `Downloaded whatsapp-sticker-${file.id.slice(0, 8)}.webp. Attach it in WhatsApp from your files.`,
    };
  } catch {
    return { ok: false, message: "The download couldn't start. Please try again." };
  }
}
