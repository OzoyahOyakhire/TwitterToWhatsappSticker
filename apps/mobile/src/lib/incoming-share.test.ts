import { describe, expect, it, vi } from "vitest";
import {
  setIncomingShareItem,
  shareItemFromPayload,
  subscribeIncomingShare,
  takeIncomingShareItem,
} from "./incoming-share";

describe("shareItemFromPayload", () => {
  it("turns a shared video file into a clip for the composer", () => {
    const item = shareItemFromPayload({
      files: [{ path: "file:///cache/shared/party.mp4", fileName: "party.mp4", fileSize: 2048, mimeType: "video/mp4" }],
      webUrl: null,
      text: null,
    });
    expect(item).toEqual({
      kind: "clip",
      clip: {
        uri: "file:///cache/shared/party.mp4",
        name: "party.mp4",
        size: 2048,
        mimeType: "video/mp4",
        kind: "video",
        origin: "share",
      },
    });
  });

  it("fills in missing file metadata from the path", () => {
    const item = shareItemFromPayload({
      files: [{ path: "file:///cache/loop.gif", fileName: null, fileSize: null, mimeType: null }],
      webUrl: null,
      text: null,
    });
    expect(item?.kind).toBe("clip");
    expect(item?.clip?.name).toBe("loop.gif");
    expect(item?.clip?.mimeType).toBe("image/gif");
    expect(item?.clip?.kind).toBe("image");
    expect(item?.clip?.size).toBeNull();
  });

  it("prefers a web URL and falls back to a link inside shared text", () => {
    expect(
      shareItemFromPayload({ files: [], webUrl: "https://x.com/a/status/1", text: "https://other.example/x" }),
    ).toEqual({ kind: "link", url: "https://x.com/a/status/1" });

    expect(
      shareItemFromPayload({
        files: [],
        webUrl: null,
        text: "omg watch this https://x.com/a/status/2 \u{1F602}",
      }),
    ).toEqual({ kind: "link", url: "https://x.com/a/status/2" });

    expect(shareItemFromPayload({ files: [], webUrl: null, text: "just text" })).toBeNull();
  });
});

describe("incoming share inbox", () => {
  it("hands the pending item to the composer exactly once", () => {
    const listener = vi.fn();
    const unsubscribe = subscribeIncomingShare(listener);
    setIncomingShareItem({ kind: "link", url: "https://x.com/a/status/3" });
    expect(listener).toHaveBeenCalledTimes(1);
    expect(takeIncomingShareItem()).toEqual({ kind: "link", url: "https://x.com/a/status/3" });
    expect(takeIncomingShareItem()).toBeNull();
    unsubscribe();
    setIncomingShareItem(null);
    expect(listener).toHaveBeenCalledTimes(1);
  });
});
