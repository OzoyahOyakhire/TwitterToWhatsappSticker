import { Asset } from "expo-asset";
import * as Haptics from "expo-haptics";
import type { NativeAddPackResult, NativePackRequest, NativePackSticker } from "../../modules/whatsapp-stickers";
import { stickerDownloadUrl } from "./api";
import { downloadStickerToDisk, localStickerUri } from "./files";
import {
  DEFAULT_USER_EMOJIS,
  PACK_PUBLISHER,
  STARTER_PACK_META,
  packIdentifierFor,
  packNameFor,
  userStickerAccessibilityText,
} from "./pack";
import { addStickerPack, getWhatsAppStatus, hasNativeStickerBridge, isPackAdded } from "./whatsapp";

const STARTER_ASSETS: readonly number[] = [
  require("@/assets/stickers/starter-laugh.webp"),
  require("@/assets/stickers/starter-spark.webp"),
];
const TRAY_ICON_ASSET: number = require("@/assets/stickers/tray-icon.png");

async function bundleAssetUri(moduleRef: number): Promise<string> {
  const asset = Asset.fromModule(moduleRef);
  await asset.downloadAsync();
  const uri = asset.localUri ?? asset.uri;
  if (!uri) throw new Error("Couldn't prepare a bundled sticker asset.");
  return uri;
}

export interface TrayStickerInfo {
  id: string;
  label?: string | null;
}

/**
 * Build the WhatsApp pack request for a sticker: the user's animated WebP plus
 * two animated starter stickers (WhatsApp requires at least 3), and the 96×96
 * tray icon. Makes sure the sticker's bytes are on disk first.
 */
export async function buildTrayPackRequest(info: TrayStickerInfo): Promise<NativePackRequest> {
  let userStickerUri = localStickerUri(info.id);
  if (!userStickerUri) {
    try {
      userStickerUri = await downloadStickerToDisk(stickerDownloadUrl(info.id), info.id);
    } catch {
      throw new Error("Couldn't download the sticker file. Check your connection and try again.");
    }
  }

  let trayIconUri: string;
  let starterUris: string[];
  try {
    const uris = await Promise.all([
      bundleAssetUri(TRAY_ICON_ASSET),
      ...STARTER_ASSETS.map((asset) => bundleAssetUri(asset)),
    ]);
    const [first, ...rest] = uris;
    if (!first) throw new Error("missing tray icon");
    trayIconUri = first;
    starterUris = rest;
  } catch {
    throw new Error("Couldn't prepare the bundled starter stickers. Reopen the app and try again.");
  }

  const stickers: NativePackSticker[] = [
    {
      uri: userStickerUri,
      emojis: [...DEFAULT_USER_EMOJIS],
      accessibilityText: userStickerAccessibilityText(info.label),
    },
  ];

  STARTER_PACK_META.forEach((meta, index) => {
    const uri = starterUris[index];
    if (!uri) return;
    stickers.push({
      uri,
      emojis: [...meta.emojis],
      accessibilityText: meta.accessibilityText,
    });
  });

  return {
    identifier: packIdentifierFor(info.id),
    name: packNameFor(info.label),
    publisher: PACK_PUBLISHER,
    trayIconUri,
    stickers,
  };
}

export interface AddToTrayOutcome {
  identifier: string;
  result: NativeAddPackResult;
}

/** Prepare the pack files and open WhatsApp's "Add pack" confirmation. */
export async function addStickerToWhatsAppTray(info: TrayStickerInfo): Promise<AddToTrayOutcome> {
  const identifier = packIdentifierFor(info.id);
  try {
    const request = await buildTrayPackRequest(info);
    const result = await addStickerPack(request);
    if (result.ok) {
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => undefined);
    }
    return { identifier, result };
  } catch (error) {
    return {
      identifier,
      result: {
        ok: false,
        reason: "error",
        message: error instanceof Error ? error.message : "Couldn't prepare the sticker pack.",
      },
    };
  }
}

export { getWhatsAppStatus, hasNativeStickerBridge, isPackAdded, packIdentifierFor, packNameFor };
