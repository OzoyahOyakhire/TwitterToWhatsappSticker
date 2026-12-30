import type { ReactNode } from "react";
import { StyleSheet, Text, View, type StyleProp, type ViewStyle } from "react-native";
import { BORDER, colors, labelMono, radii, shadows } from "@/lib/theme";

type PanelShadow = "orange" | "orangeSm" | "orangeLg" | "inkSm" | "ink" | "inkXs" | "none";

/** Paper card with the 1.5 px ink border and an optional hard offset shadow. */
export function Panel({
  children,
  shadow = "orange",
  style,
}: {
  children: ReactNode;
  shadow?: PanelShadow;
  style?: StyleProp<ViewStyle>;
}) {
  return (
    <View style={[styles.panel, shadow !== "none" && shadows[shadow], style]}>
      {children}
    </View>
  );
}

export type TagTone = "paper" | "ink" | "orange" | "butter" | "sage" | "peach";

/** Small mono uppercase pill used for trust points, codes and counters. */
export function TagPill({
  children,
  tone = "paper",
  showSquare = true,
  style,
}: {
  children: ReactNode;
  tone?: TagTone;
  showSquare?: boolean;
  style?: StyleProp<ViewStyle>;
}) {
  const background = {
    paper: colors.paper78,
    ink: colors.ink,
    orange: colors.orange,
    butter: colors.butter,
    sage: colors.sage,
    peach: colors.peach,
  }[tone];
  const textColor = tone === "ink" ? colors.paper : colors.ink;
  return (
    <View style={[styles.tag, { backgroundColor: background }, style]}>
      {showSquare ? (
        <View style={[styles.tagSquare, { backgroundColor: tone === "ink" ? colors.orange : colors.ink }]} />
      ) : null}
      <Text style={[styles.tagText, { color: textColor }]} maxFontSizeMultiplier={1.3}>
        {children}
      </Text>
    </View>
  );
}

const styles = StyleSheet.create({
  panel: {
    backgroundColor: colors.paper,
    borderColor: colors.ink,
    borderWidth: BORDER,
    borderRadius: radii.xl,
    borderCurve: "continuous",
  },
  tag: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    alignSelf: "flex-start",
    borderRadius: radii.pill,
    borderWidth: BORDER,
    borderColor: colors.ink,
    paddingHorizontal: 10,
    paddingVertical: 5,
  },
  tagSquare: {
    width: 6,
    height: 6,
    flexShrink: 0,
  },
  tagText: {
    ...labelMono,
    fontSize: 9.5,
    lineHeight: 13,
  },
});
