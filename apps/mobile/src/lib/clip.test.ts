import { describe, expect, it } from "vitest";
import {
  extractFirstLink,
  fallbackNameFromUri,
  guessMimeType,
  kindFromMime,
  labelForLink,
  validateClip,
  type Clip,
} from "./clip";

function clip(overrides: Partial<Clip> = {}): Clip {
  return {
    uri: "file:///tmp/clip.mp4",
    name: "clip.mp4",
    size: 1024,
    mimeType: "video/mp4",
    kind: "video",
    ...overrides,
  };
}

describe("clip helpers", () => {
  it("guesses MIME types from extensions and falls back to octet-stream", () => {
    expect(guessMimeType("dance.MP4")).toBe("video/mp4");
    expect(guessMimeType("cat.gif")).toBe("image/gif");
    expect(guessMimeType("weird.bin")).toBe("application/octet-stream");
  });

  it("derives a fallback name from a content URI", () => {
    expect(fallbackNameFromUri("file:///cache/ImagePicker/abc-uuid.mp4")).toBe("abc-uuid.mp4");
    expect(fallbackNameFromUri("file:///cache/abc%20clip.webm?v=1")).toBe("abc clip.webm");
    expect(fallbackNameFromUri("")).toBe("clip");
  });

  it("classifies clips from MIME type or name", () => {
    expect(kindFromMime("video/webm")).toBe("video");
    expect(kindFromMime("image/gif")).toBe("image");
    expect(kindFromMime(null, "clip.apng")).toBe("image");
    expect(kindFromMime("application/octet-stream", "notes.txt")).toBe("file");
  });

  it("extracts the first link from shared text and trims punctuation", () => {
    expect(extractFirstLink("Look at this https://x.com/studio/status/123?s=20, wild!")).toBe(
      "https://x.com/studio/status/123?s=20",
    );
    expect(extractFirstLink("no links here")).toBeNull();
    expect(extractFirstLink(null)).toBeNull();
    expect(labelForLink("https://www.x.com/studio/status/1")).toBe("x.com");
    expect(labelForLink("not a url")).toBe("Link");
  });

  it("rejects empty and oversized files before upload", () => {
    expect(validateClip(clip({ size: 0 }))?.title).toBe("That file is empty");
    const big = validateClip(clip({ size: 26 * 1024 * 1024 }));
    expect(big?.code).toBe("FILE_TOO_LARGE");
    expect(big?.message).toContain("25 MB");
    expect(validateClip(clip({ size: 25 * 1024 * 1024 }))).toBeNull();
    expect(validateClip(clip({ size: null }))).toBeNull();
  });
});
