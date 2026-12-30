import * as Sharing from "expo-sharing";
import { resolveLocalSticker } from "./files";

export interface ShareOutcome {
  ok: boolean;
  message: string;
}

/**
 * Make sure the sticker's WebP is in app storage and return its `file://` URI.
 * Native only: web previews point at the remote URL instead.
 */
export async function prepareStickerFile(sticker: { id: string; url: string }): Promise<string> {
  return resolveLocalSticker(sticker);
}

/**
 * Open the phone's share sheet with the sticker attached. The user still picks
 * the app (e.g. WhatsApp) and presses send — nothing is sent from here.
 */
export async function shareStickerFile(file: { id: string; localUri: string | null }): Promise<ShareOutcome> {
  if (!file.localUri) {
    return { ok: false, message: "The sticker file isn't ready yet. Give it a second and try again." };
  }

  let available = false;
  try {
    available = await Sharing.isAvailableAsync();
  } catch {
    available = false;
  }
  if (!available) {
    return {
      ok: false,
      message: "This device can't open a share sheet right now. Try adding the sticker to your WhatsApp tray instead.",
    };
  }

  try {
    await Sharing.shareAsync(file.localUri, {
      mimeType: "image/webp",
      dialogTitle: "Share or save sticker",
    });
    return {
      ok: true,
      message:
        "Share sheet closed. If you picked WhatsApp, choose the chat and press send — Sticker Studio can't do that part.",
    };
  } catch {
    return { ok: false, message: "Nothing was shared. You can try again, or add the sticker to your tray." };
  }
}
