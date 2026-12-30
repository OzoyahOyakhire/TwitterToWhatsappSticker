import type { ReactNode } from "react";
import { StyleSheet, Text, View, type StyleProp, type TextStyle, type ViewStyle } from "react-native";
import { colors, fonts, labelMono, titlePoster } from "@/lib/theme";

/** Orange square + mono uppercase kicker, e.g. "FIG. 01 — WHATSAPP STICKER MAKER". */
export function Kicker({
  children,
  color = colors.inkSoft,
  squareColor = colors.orange,
  style,
}: {
  children: ReactNode;
  color?: string;
  squareColor?: string;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.kicker, style]}>
      <View style={[styles.kickerSquare, { backgroundColor: squareColor }]} />
      <Text style={[styles.kickerText, { color }]} maxFontSizeMultiplier={1.35}>
        {children}
      </Text>
    </View>
  );
}

/** Condensed uppercase Anton headline. Wrap words in <Text style={{ color: colors.orange }}>. */
export function PosterTitle({
  children,
  size = 34,
  lineHeight,
  color = colors.ink,
  style,
}: {
  children: ReactNode;
  size?: number;
  lineHeight?: number;
  color?: string;
  style?: StyleProp<TextStyle>;
}) {
  return (
    <Text
      style={[titlePoster, { fontSize: size, lineHeight: lineHeight ?? Math.round(size * 0.92), color }, style]}
      maxFontSizeMultiplier={1.25}
    >
      {children}
    </Text>
  );
}

/** Mono uppercase micro text: module bars, spec cells, fine print. */
export function Mono({
  children,
  size = 10.5,
  color = colors.inkSoft,
  style,
  numberOfLines,
}: {
  children: ReactNode;
  size?: number;
  color?: string;
  style?: StyleProp<TextStyle>;
  numberOfLines?: number;
}) {
  return (
    <Text
      style={[labelMono, { fontSize: size, lineHeight: Math.round(size * 1.45), color }, style]}
      numberOfLines={numberOfLines}
      maxFontSizeMultiplier={1.35}
    >
      {children}
    </Text>
  );
}

/** Soft Specimen body copy (Manrope). */
export function Body({
  children,
  size = 15,
  color = colors.inkSoft,
  weight = "regular",
  style,
}: {
  children: ReactNode;
  size?: number;
  color?: string;
  weight?: "regular" | "medium" | "semibold" | "bold" | "extrabold";
  style?: StyleProp<TextStyle>;
}) {
  const family = {
    regular: fonts.regular,
    medium: fonts.medium,
    semibold: fonts.semibold,
    bold: fonts.bold,
    extrabold: fonts.extrabold,
  }[weight];
  return (
    <Text style={[{ fontFamily: family, fontSize: size, lineHeight: Math.round(size * 1.5), color }, style]}>
      {children}
    </Text>
  );
}

const styles = StyleSheet.create({
  kicker: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  kickerSquare: {
    width: 8,
    height: 8,
    flexShrink: 0,
  },
  kickerText: {
    ...labelMono,
    fontSize: 10.5,
    lineHeight: 15,
    flexShrink: 1,
  },
});
