import { kv } from "./kv";

/**
 * On-device memory of stickers created in this app. There are no accounts: the
 * server hands out a delete token once when a conversion starts, and we keep it
 * here so this phone can delete the sticker later.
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

const STORAGE_KEY = "wa-sticker:mobile:owned:v1";
const MAX_ENTRIES = 50;
const LABEL_PREFIX = "wa-sticker:mobile:label:";

const listeners = new Set<() => void>();

function emit(): void {
  for (const listener of Array.from(listeners)) {
    try {
      listener();
    } catch {
      // A subscriber must never break the store.
    }
  }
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

/** Raw snapshot string for `useSyncExternalStore`. */
export function getOwnedSnapshot(): string {
  return kv.getItem(STORAGE_KEY) ?? "";
}

/** Subscribe to changes made in this app. */
export function subscribeOwned(listener: () => void): () => void {
  listeners.add(listener);
  return () => {
    listeners.delete(listener);
  };
}

/** Parse the snapshot into valid entries, newest first. */
export function parseOwned(raw: string): OwnedSticker[] {
  if (!raw) return [];
  try {
    const parsed: unknown = JSON.parse(raw);
    if (!Array.isArray(parsed)) return [];
    return parsed
      .filter(isOwnedSticker)
      .map((entry) => ({
        ...entry,
        label: typeof entry.label === "string" ? entry.label : undefined,
        size: typeof entry.size === "number" ? entry.size : undefined,
        durationSeconds: typeof entry.durationSeconds === "number" ? entry.durationSeconds : undefined,
      }))
      .sort((a, b) => (a.createdAt < b.createdAt ? 1 : -1));
  } catch {
    return [];
  }
}

export function listOwned(): OwnedSticker[] {
  return parseOwned(getOwnedSnapshot());
}

export function getOwned(id: string): OwnedSticker | null {
  return listOwned().find((entry) => entry.id === id) ?? null;
}

/** Insert or merge an entry (newest first), then notify subscribers. */
export function rememberSticker(entry: OwnedSticker): void {
  const existing = listOwned();
  const previous = existing.find((candidate) => candidate.id === entry.id);
  const merged: OwnedSticker = {
    ...previous,
    ...entry,
    label: entry.label ?? previous?.label,
    size: entry.size ?? previous?.size,
    durationSeconds: entry.durationSeconds ?? previous?.durationSeconds,
  };
  const next = [merged, ...existing.filter((candidate) => candidate.id !== entry.id)].slice(0, MAX_ENTRIES);
  kv.setItem(STORAGE_KEY, JSON.stringify(next));
  emit();
}

export function patchSticker(id: string, patch: Partial<Omit<OwnedSticker, "id" | "deleteToken">>): void {
  const existing = getOwned(id);
  if (!existing) return;
  rememberSticker({ ...existing, ...patch });
}

export function forgetSticker(id: string): void {
  const next = listOwned().filter((entry) => entry.id !== id);
  kv.setItem(STORAGE_KEY, JSON.stringify(next));
  emit();
}

/** Remember a display label while a job is converting. */
export function rememberJobLabel(conversionId: string, label: string): void {
  kv.setItem(`${LABEL_PREFIX}${conversionId}`, label.slice(0, 120));
}

export function recallJobLabel(conversionId: string): string | null {
  return kv.getItem(`${LABEL_PREFIX}${conversionId}`);
}

export function forgetJobLabel(conversionId: string): void {
  kv.removeItem(`${LABEL_PREFIX}${conversionId}`);
}
