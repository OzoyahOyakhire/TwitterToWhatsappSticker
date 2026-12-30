/** Web preview build: the browser's own localStorage. */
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
      // Storage unavailable — history is simply not persisted.
    }
  },
  removeItem(key: string): void {
    try {
      backend()?.removeItem(key);
    } catch {
      // Ignore.
    }
  },
};
