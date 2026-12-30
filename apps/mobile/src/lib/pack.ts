/**
 * Pure pack rules shared by the tray flow and its tests. WhatsApp builds
 * stickers into packs of 3–30 and rejects mixed static/animated packs, so each
 * Sticker Studio pack bundles the user's sticker with two animated starters.
 */
export const PACK_PUBLISHER = "Sticker Studio";
export const MAX_PACK_NAME_LENGTH = 128;
export const MAX_ACCESSIBILITY_LENGTH = 255;

export interface StarterStickerMeta {
  key: string;
  fileName: string;
  emojis: string[];
  accessibilityText: string;
}

export const STARTER_PACK_META: readonly StarterStickerMeta[] = [
  {
    key: "laugh",
    fileName: "starter-laugh.webp",
    emojis: ["😂", "😄", "✨"],
    accessibilityText: "A laughing yellow smiley face bounces and cries tears of joy.",
  },
  {
    key: "spark",
    fileName: "starter-spark.webp",
    emojis: ["✨", "🔥", "⭐"],
    accessibilityText: "An orange spark spins and pulses with small sparkles around it.",
  },
];

export const DEFAULT_USER_EMOJIS: readonly string[] = ["😀", "✨"];

/** Deterministic pack id per sticker, so re-adding never creates duplicate packs. */
export function packIdentifierFor(stickerId: string): string {
  return `studio-${stickerId}`;
}

/**
 * WhatsApp only accepts letters, digits, `_ . , ' -` and spaces in pack names.
 * Turns a file name or link host into a short, safe label.
 */
export function sanitizePackLabel(label: string | null | undefined): string {
  const cleaned = (label ?? "")
    .replace(/\.[A-Za-z0-9]{1,5}$/, "")
    .replace(/[^A-Za-z0-9 _.,'-]+/g, " ")
    .replace(/\.\.+/g, " ")
    .replace(/\s+/g, " ")
    .trim()
    .slice(0, 40)
    .trim();
  return cleaned || "My clip";
}

export function packNameFor(label: string | null | undefined): string {
  return `Sticker Studio - ${sanitizePackLabel(label)}`.slice(0, MAX_PACK_NAME_LENGTH);
}

export function userStickerAccessibilityText(label: string | null | undefined): string {
  return `Animated sticker: ${sanitizePackLabel(label)}`.slice(0, MAX_ACCESSIBILITY_LENGTH);
}
