import { extractFirstLink, fallbackNameFromUri, guessMimeType, kindFromMime, type Clip } from "./clip";
import type { SharedPayload } from "./share-intent";

/**
 * Tiny in-memory inbox that carries a shared clip/link from the root layout
 * (which receives the OS share intent) to the home screen's composer.
 */
export interface IncomingShareItem {
  kind: "clip" | "link";
  clip?: Clip;
  url?: string;
}

let pending: IncomingShareItem | null = null;
const listeners = new Set<() => void>();

export function setIncomingShareItem(item: IncomingShareItem | null): void {
  pending = item;
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      // ignore subscriber errors
    }
  }
}

export function takeIncomingShareItem(): IncomingShareItem | null {
  const item = pending;
  pending = null;
  return item;
}

export function subscribeIncomingShare(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/**
 * Turn an OS share intent into something the composer understands: a clip when
 * a video/image/file was shared, otherwise the first link in the URL or text.
 */
export function shareItemFromPayload(payload: SharedPayload): IncomingShareItem | null {
  const file = payload.files[0];
  if (file && file.path) {
    const name = file.fileName || fallbackNameFromUri(file.path, "shared-clip");
    const mimeType = file.mimeType || guessMimeType(name);
    return {
      kind: "clip",
      clip: {
        uri: file.path,
        name,
        size: typeof file.fileSize === "number" ? file.fileSize : null,
        mimeType,
        kind: kindFromMime(mimeType, name),
        origin: "share",
      },
    };
  }
  const link = payload.webUrl || extractFirstLink(payload.text);
  if (link) return { kind: "link", url: link };
  return null;
}
