import { Directory, File, Paths } from "expo-file-system";

/**
 * On-device copies of finished stickers. Stored in the app's document folder
 * (not cache) so previews, sharing and "Add to WhatsApp tray" keep working
 * offline and after the app restarts.
 */
function stickersDirectory(): Directory {
  const dir = new Directory(Paths.document, "stickers");
  if (!dir.exists) {
    dir.create({ intermediates: true, idempotent: true });
  }
  return dir;
}

function stickerFile(id: string): File {
  return new File(stickersDirectory(), `${id}.webp`);
}

/** Local file:// URI for a cached sticker, or null when it isn't on disk. */
export function localStickerUri(id: string): string | null {
  try {
    const file = stickerFile(id);
    return file.exists ? file.uri : null;
  } catch {
    return null;
  }
}

/** Download the sticker's WebP to app storage (idempotent). Returns its file:// URI. */
export async function downloadStickerToDisk(url: string, id: string): Promise<string> {
  const target = stickerFile(id);
  if (target.exists && target.size > 0) return target.uri;
  const output = await File.downloadFileAsync(url, target, { idempotent: true });
  return output.uri;
}

/** Returns a local URI for the sticker, downloading it first when needed. */
export async function resolveLocalSticker(sticker: { id: string; url: string }): Promise<string> {
  const existing = localStickerUri(sticker.id);
  if (existing) return existing;
  return downloadStickerToDisk(sticker.url, sticker.id);
}

export function deleteLocalSticker(id: string): void {
  try {
    const file = stickerFile(id);
    if (file.exists) file.delete();
  } catch {
    // Best effort cleanup; the remote sticker is already gone.
  }
}
