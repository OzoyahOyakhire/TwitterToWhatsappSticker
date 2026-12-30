/**
 * Shared TypeScript contract between the app and the native WhatsAppStickers
 * module (Kotlin on Android, Swift on iOS). Nothing in this file loads native
 * code, so it is safe to import on the web preview build too.
 */

/** One sticker going into a pack. URIs must be `file://` URIs to local WebP files. */
export interface NativePackSticker {
  /** Local file URI of a 512×512 animated WebP (≤ 500 KB). */
  uri: string;
  /** 1–3 emoji hints WhatsApp uses to surface the sticker in search. */
  emojis: string[];
  /** Short spoken description, up to 255 characters for animated stickers. */
  accessibilityText: string;
}

/** Everything the native side needs to register (Android) or hand off (iOS) a pack. */
export interface NativePackRequest {
  /** Allowed characters: letters, digits, `_ . -`; max 128 chars; no `..`. */
  identifier: string;
  /** Display name shown in WhatsApp (max 128 chars). */
  name: string;
  /** Publisher name shown in WhatsApp. */
  publisher: string;
  /** Local file URI of a 96×96 PNG tray icon (≤ 50 KB). */
  trayIconUri: string;
  /** 3–30 animated stickers. WhatsApp rejects packs that mix static and animated stickers. */
  stickers: NativePackSticker[];
}

export type NativeAddPackResult =
  | { ok: true; identifier: string; packageName: string }
  | {
      ok: false;
      reason: "whatsapp_not_installed" | "invalid_pack" | "unavailable" | "launch_failed" | "error" | string;
      message: string;
      identifier?: string;
    };

export interface NativeWhatsAppStatus {
  whatsappInstalled: boolean;
  businessInstalled: boolean;
  authority: string;
}

export interface NativePackSummary {
  identifier: string;
  name: string;
  createdAt: string;
  stickerCount: number;
  animated: boolean;
}

/** Shape of the native module exposed with `requireNativeModule("WhatsAppStickers")`. */
export interface WhatsAppStickersNativeModule {
  getStatus(): Promise<NativeWhatsAppStatus>;
  addStickerPack(request: NativePackRequest): Promise<NativeAddPackResult>;
  /** Android only: checks WhatsApp's whitelist provider. Always false on iOS. */
  isPackAdded(identifier: string): Promise<boolean>;
  listPacks(): Promise<NativePackSummary[]>;
}
