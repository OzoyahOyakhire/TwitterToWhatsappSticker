import { describe, expect, it } from "vitest";
import {
  MAX_ACCESSIBILITY_LENGTH,
  MAX_PACK_NAME_LENGTH,
  STARTER_PACK_META,
  packIdentifierFor,
  packNameFor,
  sanitizePackLabel,
  userStickerAccessibilityText,
} from "./pack";

const WHATSAPP_NAME_PATTERN = /^[\w\-.,'\s]+$/;

describe("packIdentifierFor", () => {
  it("is deterministic and only uses characters WhatsApp allows", () => {
    const id = packIdentifierFor("39eb4223-9a1f-4d3a-8b6e-1234567890ab");
    expect(id).toBe("studio-39eb4223-9a1f-4d3a-8b6e-1234567890ab");
    expect(id).toBe(packIdentifierFor("39eb4223-9a1f-4d3a-8b6e-1234567890ab"));
    expect(id.length).toBeLessThanOrEqual(128);
    expect(WHATSAPP_NAME_PATTERN.test(id)).toBe(true);
    expect(id).not.toContain("..");
  });
});

describe("sanitizePackLabel", () => {
  it("drops the file extension and cleans up separators", () => {
    expect(sanitizePackLabel("dance-party.mp4")).toBe("dance-party");
    expect(sanitizePackLabel("cat GIF!!.webm")).toBe("cat GIF");
    expect(sanitizePackLabel("  weird..name  ")).toBe("weird name");
  });

  it("turns emoji-only or empty labels into a friendly default", () => {
    expect(sanitizePackLabel("\u{1F525}\u{1F525}")).toBe("My clip");
    expect(sanitizePackLabel("")).toBe("My clip");
    expect(sanitizePackLabel(null)).toBe("My clip");
  });

  it("keeps labels short enough to read in WhatsApp", () => {
    const cleaned = sanitizePackLabel("a".repeat(80));
    expect(cleaned.length).toBe(40);
  });
});

describe("packNameFor", () => {
  it("prefixes the studio name and stays within WhatsApp's 128-character limit", () => {
    expect(packNameFor("dance.mp4")).toBe("Sticker Studio - dance");
    const long = packNameFor("x".repeat(300));
    expect(long.length).toBeLessThanOrEqual(MAX_PACK_NAME_LENGTH);
    expect(long).toBe(`Sticker Studio - ${"x".repeat(40)}`);
    expect(WHATSAPP_NAME_PATTERN.test(long)).toBe(true);
    expect(long).not.toContain("..");
  });
});

describe("userStickerAccessibilityText", () => {
  it("describes the sticker without exceeding WhatsApp's limit", () => {
    expect(userStickerAccessibilityText("dance.mp4")).toBe("Animated sticker: dance");
    const long = userStickerAccessibilityText("y".repeat(400));
    expect(long.length).toBeLessThanOrEqual(MAX_ACCESSIBILITY_LENGTH);
    expect(long).toBe(`Animated sticker: ${"y".repeat(40)}`);
  });
});

describe("STARTER_PACK_META", () => {
  it("has two animated starters (so a pack reaches WhatsApp's minimum of three)", () => {
    expect(STARTER_PACK_META).toHaveLength(2);
    for (const starter of STARTER_PACK_META) {
      expect(starter.fileName).toMatch(/\.webp$/);
      expect(starter.emojis.length).toBeGreaterThanOrEqual(1);
      expect(starter.emojis.length).toBeLessThanOrEqual(3);
      expect(starter.accessibilityText.length).toBeLessThanOrEqual(255);
    }
  });
});
