import { STICKER_SPEC } from "@whatsapp-sticker/shared/media";
import { StyleSheet, Text, View } from "react-native";
import { formatBytes, formatSeconds } from "@/lib/format";
import { BORDER, colors, labelMono } from "@/lib/theme";

const SPEC_CELLS = ["512 × 512 px", "≤ 500 KB", "≤ 10.0 sec"] as const;

/** Hero spec strip: three mono cells between ink rules. */
export function SpecStrip() {
  return (
    <View style={styles.strip}>
      {SPEC_CELLS.map((item, index) => (
        <View key={item} style={[styles.stripCell, index === 0 ? styles.stripCellFirst : styles.stripCellDivider]}>
          <Text
            style={styles.stripText}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.82}
            maxFontSizeMultiplier={1.2}
          >
            {item}
          </Text>
        </View>
      ))}
    </View>
  );
}

/** The three hard numbers every finished sticker hits. */
export function SpecStats({ size, durationSeconds }: { size: number; durationSeconds: number }) {
  const cells = [
    { label: "Size", value: formatBytes(size) },
    { label: "Length", value: formatSeconds(durationSeconds) },
    { label: "Canvas", value: `${STICKER_SPEC.width}×${STICKER_SPEC.height}` },
  ];

  return (
    <View style={styles.stats}>
      {cells.map((cell, index) => (
        <View key={cell.label} style={[styles.statCell, index > 0 && styles.statDivider]}>
          <Text style={styles.statLabel}>{cell.label}</Text>
          <Text
            style={styles.statValue}
            numberOfLines={1}
            adjustsFontSizeToFit
            minimumFontScale={0.78}
            maxFontSizeMultiplier={1.25}
          >
            {cell.value}
          </Text>
        </View>
      ))}
    </View>
  );
}

const styles = StyleSheet.create({
  strip: {
    flexDirection: "row",
    borderTopWidth: BORDER,
    borderBottomWidth: BORDER,
    borderColor: colors.ink,
  },
  stripCell: {
    flex: 1,
    minHeight: 36,
    justifyContent: "center",
    paddingHorizontal: 8,
  },
  stripCellFirst: {
    paddingLeft: 0,
  },
  stripCellDivider: {
    borderLeftWidth: 1,
    borderLeftColor: colors.ink16,
  },
  stripText: {
    ...labelMono,
    fontSize: 10,
    color: colors.ink,
  },
  stats: {
    flexDirection: "row",
    borderWidth: BORDER,
    borderColor: colors.ink,
    borderRadius: 16,
    backgroundColor: colors.paper,
    overflow: "hidden",
    borderCurve: "continuous",
  },
  statCell: {
    flex: 1,
    paddingVertical: 10,
    paddingHorizontal: 10,
  },
  statDivider: {
    borderLeftWidth: 1,
    borderLeftColor: colors.ink16,
  },
  statLabel: {
    ...labelMono,
    fontSize: 9.5,
    color: colors.inkMute,
  },
  statValue: {
    marginTop: 4,
    fontFamily: "Manrope_800ExtraBold",
    fontSize: 16,
    letterSpacing: -0.2,
    color: colors.ink,
  },
});
