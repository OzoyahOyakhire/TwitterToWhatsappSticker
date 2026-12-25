/**
 * Client-side memory of stickers created in this browser.
 *
 * There are no accounts: the server hands out a delete token exactly once (in
 * the 202 response from /api/convert or /api/extract). We keep it in
 * localStorage so this browser can later delete the sticker; read endpoints
 * never reveal it.
 */

export interface OwnedSticker {
  id: string;
  deleteToken: string;
  createdAt: string;
  /** Human label such as the original file name or link host. */
  label?: string;
  size?: number;
  durationSeconds?: number;
}

const STORAGE_KEY = "wa-sticker:owned:v1";
const MAX_ENTRIES = 30;
const STORE_EVENT = "wa-sticker:store-changed";

function emitStoreChange(): void {
  if (typeof window === "undefined") return;
  window.dispatchEvent(new Event(STORE_EVENT));
}

function isOwnedSticker(value: unknown): value is OwnedSticker {
  if (!value || typeof value !== "object") return false;
  const record = value as Record<string, unknown>;
  return (
    typeof record.id === "string" &&
    /^[0-9a-f-]{36}$/i.test(record.id) &&
    typeof record.deleteToken === "string" &&
    /^[0-9a-f]{64}$/i.test(record.deleteToken) &&
    typeof record.createdAt === "string"
  );
}

function readStore(): OwnedSticker[] {
  if (typeof window === "undefined") return [];
  try {
    const raw = window.localStorage.getItem(STORAGE_KEY);
    if (!raw) return [];
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed) ? parsed.filter(isOwnedSticker) : [];
  } catch {
    return [];
  }
}

function writeStore(entries: OwnedSticker[]): void {
  if (typeof window === "undefined") return;
  try {
    window.localStorage.setItem(STORAGE_KEY, JSON.stringify(entries.slice(0, MAX_ENTRIES)));
    emitStoreChange();
  } catch {
    // Storage can be unavailable (private mode, quota); the app still works, only delete is lost.
  }
}

/** Raw localStorage snapshot for `useSyncExternalStore` (a stable primitive). */
export function getOwnedStickersSnapshot(): string {
  if (typeof window === "undefined") return "";
  try {
    return window.localStorage.getItem(STORAGE_KEY) ?? "";
  } catch {
    return "";
  }
}

/** Subscribe to changes made in this tab or other tabs. */
export function subscribeOwnedStickers(onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  const onStorage = (event: StorageEvent) => {
    if (event.key === STORAGE_KEY || event.key === null) onStoreChange();
  };
  window.addEventListener("storage", onStorage);
  window.addEventListener(STORE_EVENT, onStoreChange);
  return () => {
    window.removeEventListener("storage", onStorage);
    window.removeEventListener(STORE_EVENT, onStoreChange);
  };
}

/** Parse a raw snapshot into valid entries, newest first. */
export function parseOwnedStickers(raw: string): OwnedSticker[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    return Array.isArray(parsed)
      ? parsed.filter(isOwnedSticker).sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1))
      : [];
  } catch {
    return [];
  }
}

/** Insert or merge an entry (newest first). */
export function rememberSticker(entry: OwnedSticker): void {
  const existing = readStore();
  const previous = existing.find((candidate) => candidate.id === entry.id);
  const merged: OwnedSticker = {
    ...previous,
    ...entry,
    label: entry.label ?? previous?.label,
    size: entry.size ?? previous?.size,
    durationSeconds: entry.durationSeconds ?? previous?.durationSeconds,
  };
  writeStore([merged, ...existing.filter((candidate) => candidate.id !== entry.id)]);
}

export function listOwnedStickers(): OwnedSticker[] {
  return parseOwnedStickers(getOwnedStickersSnapshot());
}

export function getOwnedSticker(id: string): OwnedSticker | null {
  return readStore().find((entry) => entry.id === id) ?? null;
}

export function getDeleteToken(id: string): string | null {
  return getOwnedSticker(id)?.deleteToken ?? null;
}

export function forgetSticker(id: string): void {
  writeStore(readStore().filter((entry) => entry.id !== id));
}

const LABEL_PREFIX = "wa-sticker:label:";

/** Remember a display label for an in-progress conversion (session-scoped). */
export function rememberJobLabel(conversionId: string, label: string): void {
  if (typeof window === "undefined") return;
  try {
    window.sessionStorage.setItem(`${LABEL_PREFIX}${conversionId}`, label.slice(0, 120));
  } catch {
    // Optional nicety only.
  }
}

export function recallJobLabel(conversionId: string): string | null {
  if (typeof window === "undefined") return null;
  try {
    return window.sessionStorage.getItem(`${LABEL_PREFIX}${conversionId}`);
  } catch {
    return null;
  }
}

/** `useSyncExternalStore` adapters for the session-scoped job label. */
export function subscribeJobLabel(_conversionId: string, onStoreChange: () => void): () => void {
  if (typeof window === "undefined") return () => undefined;
  window.addEventListener("storage", onStoreChange);
  return () => window.removeEventListener("storage", onStoreChange);
}

export function getJobLabelSnapshot(conversionId: string): string | null {
  return recallJobLabel(conversionId);
}
