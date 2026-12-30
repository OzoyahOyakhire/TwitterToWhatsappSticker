import { requireNativeModule } from "expo";
import type {
  NativeAddPackResult,
  NativePackRequest,
  NativePackSummary,
  NativeWhatsAppStatus,
  WhatsAppStickersNativeModule,
} from "../../modules/whatsapp-stickers";

/**
 * Binding for the local `whatsapp-stickers` Expo module (Kotlin on Android,
 * Swift on iOS). Loaded lazily so the web preview build never touches it.
 */
let nativeModule: WhatsAppStickersNativeModule | null = null;
try {
  nativeModule = requireNativeModule<WhatsAppStickersNativeModule>("WhatsAppStickers");
} catch {
  // Expo Go (or a build without the local module) doesn't ship WhatsAppStickers.
  // Every helper below degrades to a friendly "not available" result instead of crashing.
}

const EMPTY_STATUS: NativeWhatsAppStatus = { whatsappInstalled: false, businessInstalled: false, authority: "" };

/** True in builds that include the local WhatsApp sticker-pack module (not Expo Go / web). */
export function hasNativeStickerBridge(): boolean {
  return nativeModule !== null;
}

export async function getWhatsAppStatus(): Promise<NativeWhatsAppStatus> {
  if (!nativeModule) return EMPTY_STATUS;
  try {
    return await nativeModule.getStatus();
  } catch {
    return EMPTY_STATUS;
  }
}

export async function addStickerPack(request: NativePackRequest): Promise<NativeAddPackResult> {
  if (!nativeModule) {
    return { ok: false, reason: "unavailable", message: "WhatsApp packs aren't available in this build." };
  }
  try {
    return await nativeModule.addStickerPack(request);
  } catch (error) {
    return {
      ok: false,
      reason: "error",
      message: error instanceof Error ? error.message : "Couldn't prepare the sticker pack.",
    };
  }
}

export async function isPackAdded(identifier: string): Promise<boolean> {
  if (!nativeModule) return false;
  try {
    return await nativeModule.isPackAdded(identifier);
  } catch {
    return false;
  }
}

export async function listNativePacks(): Promise<NativePackSummary[]> {
  if (!nativeModule) return [];
  try {
    return await nativeModule.listPacks();
  } catch {
    return [];
  }
}

export async function isWhatsAppInstalled(): Promise<boolean> {
  const status = await getWhatsAppStatus();
  return status.whatsappInstalled || status.businessInstalled;
}
