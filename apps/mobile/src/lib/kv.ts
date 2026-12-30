import "expo-sqlite/localStorage/install";

/**
 * Synchronous key-value storage backed by SQLite on iOS/Android (the web
 * preview build uses kv.web.ts). Keeps the same tiny surface we need for
 * sticker history and preferences.
 */
interface StorageLike {
  getItem(key: string): string | null;
  setItem(key: string, value: string): void;
  removeItem(key: string): void;
}

function backend(): StorageLike | null {
  const candidate = (globalThis as { localStorage?: StorageLike }).localStorage;
  return candidate ?? null;
}

export const kv = {
  getItem(key: string): string | null {
    try {
      return backend()?.getItem(key) ?? null;
    } catch {
      return null;
    }
  },
  setItem(key: string, value: string): void {
    try {
      backend()?.setItem(key, value);
    } catch {
      // Storage can be unavailable (quota, restricted device); the app still works,
      // only the on-device history is lost.
    }
  },
  removeItem(key: string): void {
    try {
      backend()?.removeItem(key);
    } catch {
      // Ignore — see setItem.
    }
  },
};
