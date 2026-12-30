import { useState } from "react";
import { StyleSheet, Text, View } from "react-native";
import { localStickerUri } from "@/lib/files";
import { BORDER, colors } from "@/lib/theme";
import { StickerPreview } from "./sticker-preview";

const FALLBACK_TILES = [
  { emoji: "😂", background: colors.butter },
  { emoji: "🔥", background: colors.peach },
  { emoji: "✨", background: colors.sage },
] as const;

const DEFAULT_TILE = { emoji: "✨", background: colors.sage } as const;

/**
 * Small square for a sticker in history lists: the cached animated WebP when
 * it's on disk, otherwise a pastel emoji tile like the web app uses.
 */
export function HistoryTile({ id, index, size }: { id: string; index: number; size: number }) {
  const [uri] = useState<string | null>(() => {
    try {
      return localStickerUri(id);
    } catch {
      return null;
    }
  });
  const radius = Math.round(size * 0.2);

  if (uri) {
    return <StickerPreview uri={uri} size={size} radius={radius} />;
  }

  const tile = FALLBACK_TILES[((index % FALLBACK_TILES.length) + FALLBACK_TILES.length) % FALLBACK_TILES.length] ?? DEFAULT_TILE;
  return (
    <View
      accessible={false}
      style={[
        styles.fallback,
        {
          width: size,
          height: size,
          borderRadius: radius,
          backgroundColor: tile.background,
        },
      ]}
    >
      <Text style={{ fontSize: Math.round(size * 0.46) }}>{tile.emoji}</Text>
    </View>
  );
}

const styles = StyleSheet.create({
  fallback: {
    borderWidth: BORDER,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
});
