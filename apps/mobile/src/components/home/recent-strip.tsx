import { useRouter } from "expo-router";
import { ArrowUpRight } from "lucide-react-native";
import { Pressable, ScrollView, StyleSheet, Text, View } from "react-native";
import { HistoryTile } from "@/components/ui/history-tile";
import { Body, Kicker, PosterTitle } from "@/components/ui/typography";
import type { OwnedSticker } from "@/lib/history";
import { formatBytes, formatSeconds, formatShortDate } from "@/lib/format";
import { BORDER, colors, fonts, labelMono, radii, shadows } from "@/lib/theme";
import { useOwnedStickers } from "@/lib/use-owned";

const MAX_VISIBLE = 6;

export function recentMeta(entry: OwnedSticker): string {
  const parts = [formatShortDate(entry.createdAt)];
  if (entry.size) parts.push(formatBytes(entry.size));
  if (entry.durationSeconds) parts.push(formatSeconds(entry.durationSeconds));
  return parts.join(" · ");
}

/** Horizontal strip of stickers saved on this device — hidden when there are none. */
export function RecentStrip() {
  const router = useRouter();
  const entries = useOwnedStickers().slice(0, MAX_VISIBLE);
  if (entries.length === 0) return null;

  return (
    <View style={styles.section}>
      <View style={styles.head}>
        <View style={{ flex: 1 }}>
          <Kicker>SAVED ON THIS PHONE</Kicker>
          <PosterTitle size={27} lineHeight={26} style={{ marginTop: 8 }}>
            STICKERS YOU MADE HERE.
          </PosterTitle>
        </View>
      </View>
      <View style={{ paddingHorizontal: 16 }}>
        <Body size={13} style={{ marginTop: 8 }}>
          {"No account needed: this list lives on this phone only. Open one to share it again, add it to your tray, or delete it."}
        </Body>
      </View>

      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        style={styles.scroller}
        contentContainerStyle={styles.scrollerContent}
      >
        {entries.map((entry, index) => (
          <Pressable
            key={entry.id}
            accessibilityRole="button"
            accessibilityLabel={`Open sticker ${entry.label ?? "Sticker"}`}
            onPress={() => router.push({ pathname: "/sticker/[id]", params: { id: entry.id } })}
            style={({ pressed }) => [styles.card, pressed && styles.cardPressed]}
          >
            <HistoryTile id={entry.id} index={index} size={46} />
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.cardTitle} numberOfLines={1}>
                {entry.label ?? "Sticker"}
              </Text>
              <Text style={styles.cardMeta} numberOfLines={1}>
                {recentMeta(entry)}
              </Text>
            </View>
            <View style={styles.cardChip}>
              <ArrowUpRight size={15} color={colors.ink} strokeWidth={2.4} />
            </View>
          </Pressable>
        ))}
      </ScrollView>
    </View>
  );
}

const styles = StyleSheet.create({
  section: {
    paddingTop: 6,
    paddingBottom: 26,
  },
  head: {
    flexDirection: "row",
    alignItems: "flex-end",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
  },
  scroller: {
    marginTop: 14,
  },
  scrollerContent: {
    paddingHorizontal: 16,
    gap: 10,
    paddingBottom: 4,
  },
  card: {
    width: 260,
    minHeight: 68,
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    padding: 10,
    paddingRight: 10,
    borderRadius: radii.lg,
    borderWidth: BORDER,
    borderColor: colors.ink,
    backgroundColor: colors.paper,
    ...shadows.inkXs,
  },
  cardPressed: {
    transform: [{ translateX: 1 }, { translateY: 1 }],
    opacity: 0.94,
  },
  cardTitle: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    color: colors.ink,
  },
  cardMeta: {
    ...labelMono,
    fontSize: 8,
    letterSpacing: 0.55,
    lineHeight: 12,
    color: colors.inkSoft,
    marginTop: 4,
  },
  cardChip: {
    width: 30,
    height: 30,
    borderRadius: 9,
    borderWidth: BORDER,
    borderColor: colors.ink,
    backgroundColor: colors.cream,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
});
