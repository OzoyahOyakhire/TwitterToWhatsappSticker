import { Image } from "expo-image";
import { ImageOff } from "lucide-react-native";
import { useState, type ReactNode } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import Svg, { Defs, Pattern, Rect } from "react-native-svg";
import { BORDER, colors, labelMono, radii, shadows } from "@/lib/theme";

const CHECKER_CELL = 22;

/**
 * Checkerboard frame that shows transparent stickers off, like a design tool
 * canvas. Drawn with an SVG pattern so it tiles identically on iOS, Android and web.
 */
export function CheckerFrame({
  size,
  radius = radii.lg,
  shadow = "inkSm",
  children,
  style,
}: {
  size: number;
  radius?: number;
  shadow?: "none" | "inkXs" | "inkSm" | "ink";
  children: ReactNode;
  style?: StyleProp<ViewStyle>;
}) {
  const half = CHECKER_CELL / 2;
  return (
    <View
      style={[
        styles.frame,
        { width: size, height: size, borderRadius: radius },
        shadow !== "none" && shadows[shadow],
        style,
      ]}
    >
      <Svg style={StyleSheet.absoluteFill} width="100%" height="100%" pointerEvents="none">
        <Defs>
          <Pattern id="checker" width={CHECKER_CELL} height={CHECKER_CELL} patternUnits="userSpaceOnUse">
            <Rect x={0} y={0} width={CHECKER_CELL} height={CHECKER_CELL} fill="#FFFDF8" />
            <Rect x={0} y={0} width={half} height={half} fill="#EFE9DC" />
            <Rect x={half} y={half} width={half} height={half} fill="#EFE9DC" />
          </Pattern>
        </Defs>
        <Rect x={0} y={0} width="100%" height="100%" fill="url(#checker)" />
      </Svg>
      {children}
    </View>
  );
}

/**
 * Animated WebP sticker preview via expo-image (Glide on Android, SDWebImage /
 * libwebp on iOS, <img> on web). Shows a tidy placeholder when the file cannot
 * be loaded instead of a broken-image icon.
 */
export function StickerPreview({
  uri,
  size = 160,
  radius = radii.md,
}: {
  uri: string | null | undefined;
  size?: number;
  radius?: number;
}) {
  // Remember which URI failed so a fresh URI gets another try without an effect.
  const [failedUri, setFailedUri] = useState<string | null>(null);

  if (!uri || failedUri === uri) {
    return (
      <View
        accessible
        accessibilityRole="image"
        accessibilityLabel="Sticker preview unavailable"
        style={[styles.fallback, { width: size, height: size, borderRadius: radius }]}
      >
        <ImageOff size={Math.max(18, Math.round(size * 0.16))} color={colors.inkMute} strokeWidth={2} />
        <Text style={[styles.fallbackText, { fontSize: size < 90 ? 7.5 : 9 }]} maxFontSizeMultiplier={1.2}>
          {"Preview didn't load\nTry the download"}
        </Text>
      </View>
    );
  }

  return (
    <Image
      source={{ uri }}
      style={{ width: size, height: size, borderRadius: radius }}
      contentFit="contain"
      autoplay
      useAppleWebpCodec={false}
      transition={0}
      cachePolicy="memory-disk"
      accessibilityLabel="Animated preview of your sticker"
      onError={() => setFailedUri(uri)}
    />
  );
}

const styles = StyleSheet.create({
  frame: {
    borderWidth: BORDER,
    borderColor: colors.ink,
    overflow: "hidden",
    alignItems: "center",
    justifyContent: "center",
    borderCurve: "continuous",
  },
  fallback: {
    alignItems: "center",
    justifyContent: "center",
    gap: 6,
    padding: 8,
    borderRadius: radii.md,
    borderWidth: 1,
    borderStyle: "dashed",
    borderColor: "rgba(22, 23, 19, 0.25)",
    backgroundColor: "rgba(255, 253, 248, 0.82)",
  },
  fallbackText: {
    ...labelMono,
    color: colors.inkSoft,
    textAlign: "center",
    lineHeight: 13,
  },
});
