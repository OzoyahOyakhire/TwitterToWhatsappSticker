/** Web preview build: there is no app document directory, so use remote URLs directly. */
export function localStickerUri(_id: string): string | null {
  return null;
}

export async function downloadStickerToDisk(url: string, _id: string): Promise<string> {
  return url;
}

export async function resolveLocalSticker(sticker: { id: string; url: string }): Promise<string> {
  return sticker.url;
}

export function deleteLocalSticker(_id: string): void {
  // Nothing cached on disk in the browser preview.
}
