import { beforeEach, describe, expect, it, vi } from "vitest";

const memory = new Map<string, string>();
vi.mock("./kv", () => ({
  kv: {
    getItem: (key: string) => memory.get(key) ?? null,
    setItem: (key: string, value: string) => {
      memory.set(key, value);
    },
    removeItem: (key: string) => {
      memory.delete(key);
    },
  },
}));

// The store imports the mocked kv module, so the mock has to be declared first.
// eslint-disable-next-line import/first
import {
  forgetSticker,
  getOwned,
  listOwned,
  parseOwned,
  patchSticker,
  recallJobLabel,
  rememberJobLabel,
  rememberSticker,
  subscribeOwned,
} from "./history";

const ID_A = "39eb4223-9a1f-4d3a-8b6e-1234567890ab";
const ID_B = "8d91964b-9a1f-4d3a-8b6e-1234567890ab";
const TOKEN_A = "a".repeat(64);
const TOKEN_B = "b".repeat(64);

describe("history store", () => {
  beforeEach(() => {
    memory.clear();
  });

  it("keeps entries newest first and merges updates by id", () => {
    rememberSticker({ id: ID_A, deleteToken: TOKEN_A, createdAt: "2026-12-01T10:00:00.000Z", label: "first.mp4" });
    rememberSticker({ id: ID_B, deleteToken: TOKEN_B, createdAt: "2026-12-02T10:00:00.000Z", label: "second.mp4" });
    rememberSticker({ id: ID_A, deleteToken: TOKEN_A, createdAt: "2026-12-01T10:00:00.000Z", size: 1234 });

    const entries = listOwned();
    expect(entries.map((entry) => entry.id)).toEqual([ID_B, ID_A]);
    expect(entries[1]).toMatchObject({ id: ID_A, label: "first.mp4", size: 1234 });
  });

  it("notifies subscribers when entries change", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeOwned(listener);
    rememberSticker({ id: ID_A, deleteToken: TOKEN_A, createdAt: "2026-12-01T10:00:00.000Z" });
    expect(listener).toHaveBeenCalledTimes(1);
    patchSticker(ID_A, { durationSeconds: 4.5, label: "renamed" });
    expect(getOwned(ID_A)).toMatchObject({ durationSeconds: 4.5, label: "renamed" });
    forgetSticker(ID_A);
    expect(getOwned(ID_A)).toBeNull();
    unsubscribe();
  });

  it("drops malformed entries instead of crashing", () => {
    expect(parseOwned("not json")).toEqual([]);
    expect(parseOwned(JSON.stringify({ id: ID_A }))).toEqual([]);
    const raw = JSON.stringify([
      { id: "nope", deleteToken: TOKEN_A, createdAt: "2026-12-01T10:00:00.000Z" },
      { id: ID_A, deleteToken: "short", createdAt: "2026-12-01T10:00:00.000Z" },
      { id: ID_B, deleteToken: TOKEN_B, createdAt: "2026-12-02T10:00:00.000Z" },
    ]);
    expect(parseOwned(raw).map((entry) => entry.id)).toEqual([ID_B]);
  });

  it("remembers and forgets the display label for a running job", () => {
    rememberJobLabel(ID_A, "party-clip.mp4");
    expect(recallJobLabel(ID_A)).toBe("party-clip.mp4");
    forgetSticker(ID_A);
    rememberJobLabel(ID_B, "x.mp4");
    expect(recallJobLabel(ID_B)).toBe("x.mp4");
  });
});
