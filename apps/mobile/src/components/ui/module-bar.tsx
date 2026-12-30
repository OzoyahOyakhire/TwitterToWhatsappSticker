import type { ReactNode } from "react";
import { StyleSheet, Text, View } from "react-native";
import { colors, labelMono } from "@/lib/theme";

/** Orange square + mono label on the left, optional mono note on the right. */
export function ModuleBar({ children, right }: { children: ReactNode; right?: string }) {
  return (
    <View style={styles.bar}>
      <View style={styles.left}>
        <View style={styles.square} />
        <Text style={styles.title} maxFontSizeMultiplier={1.3}>
          {children}
        </Text>
      </View>
      {right ? (
        <Text style={styles.right} numberOfLines={1} maxFontSizeMultiplier={1.3}>
          {right}
        </Text>
      ) : null}
    </View>
  );
}

const styles = StyleSheet.create({
  bar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    flexWrap: "wrap",
    columnGap: 12,
    rowGap: 4,
  },
  left: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 1,
  },
  square: {
    width: 8,
    height: 8,
    backgroundColor: colors.orange,
    flexShrink: 0,
  },
  title: {
    ...labelMono,
    fontSize: 10.5,
    lineHeight: 15,
    color: colors.ink,
    flexShrink: 1,
  },
  right: {
    ...labelMono,
    fontSize: 9.5,
    lineHeight: 14,
    color: colors.inkMute,
  },
});
