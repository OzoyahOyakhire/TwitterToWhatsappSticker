import type {
  NativeAddPackResult,
  NativePackRequest,
  NativePackSummary,
  NativeWhatsAppStatus,
} from "../../modules/whatsapp-stickers";

/** Browser preview build: there is no native sticker-pack bridge. */
const EMPTY_STATUS: NativeWhatsAppStatus = { whatsappInstalled: false, businessInstalled: false, authority: "" };

export function hasNativeStickerBridge(): boolean {
  return false;
}

export async function getWhatsAppStatus(): Promise<NativeWhatsAppStatus> {
  return EMPTY_STATUS;
}

export async function addStickerPack(_request: NativePackRequest): Promise<NativeAddPackResult> {
  return {
    ok: false,
    reason: "unavailable",
    message: "Adding stickers to the WhatsApp tray works in the Android and iPhone app.",
  };
}

export async function isPackAdded(_identifier: string): Promise<boolean> {
  return false;
}

export async function listNativePacks(): Promise<NativePackSummary[]> {
  return [];
}

export async function isWhatsAppInstalled(): Promise<boolean> {
  return false;
}
