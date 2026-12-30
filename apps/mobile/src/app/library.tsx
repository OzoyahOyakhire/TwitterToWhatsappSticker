import { useRouter } from "expo-router";
import { ArrowLeft, ArrowUpRight, Plus } from "lucide-react-native";
import { Pressable, StyleSheet, Text, View } from "react-native";
import { recentMeta } from "@/components/home/recent-strip";
import { HistoryTile } from "@/components/ui/history-tile";
import { Panel, TagPill } from "@/components/ui/panel";
import { PillButton } from "@/components/ui/pill-button";
import { ScreenScroll } from "@/components/ui/screen";
import { Body, Kicker, Mono, PosterTitle } from "@/components/ui/typography";
import { BORDER, colors, fonts, labelMono, radii, shadows } from "@/lib/theme";
import { useOwnedStickers } from "@/lib/use-owned";

export default function LibraryScreen() {
  const router = useRouter();
  const entries = useOwnedStickers();

  const goHome = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/");
  };

  return (
    <ScreenScroll>
      <View style={styles.topRow}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel="Back to home"
          onPress={goHome}
          hitSlop={8}
          style={({ pressed }) => [styles.backButton, pressed && { opacity: 0.6 }]}
        >
          <ArrowLeft size={16} color={colors.ink} strokeWidth={2.4} />
          <Text style={styles.backText}>HOME</Text>
        </Pressable>
        {entries.length > 0 ? <TagPill tone="paper">{`${entries.length} SAVED`}</TagPill> : null}
      </View>

      <View style={{ marginTop: 14 }}>
        <Kicker>YOUR STICKERS</Kicker>
        <PosterTitle size={36} lineHeight={35} style={{ marginTop: 10 }}>
          STICKERS YOU <Text style={{ color: colors.orange }}>MADE HERE.</Text>
        </PosterTitle>
        <Body size={14} style={{ marginTop: 10 }}>
          No account needed: this list lives on this phone only. Open one to share it again, add it to your tray, or
          delete it.
        </Body>
      </View>

      {entries.length === 0 ? (
        <Panel shadow="orange" style={styles.emptyCard}>
          <Mono size={10} color={colors.inkMute}>
            NOTHING HERE YET
          </Mono>
          <PosterTitle size={28} lineHeight={27} style={{ marginTop: 10 }}>
            YOUR FIRST STICKER IS <Text style={{ color: colors.orange }}>A CLIP AWAY.</Text>
          </PosterTitle>
          <Body size={13.5} style={{ marginTop: 8 }}>
            Make one on the home screen and it shows up here — with its delete key kept safely on this phone.
          </Body>
          <View style={{ marginTop: 18 }}>
            <PillButton
              size="lg"
              fullWidth
              icon={Plus}
              label="Make your first sticker"
              onPress={() => router.dismissTo("/")}
            />
          </View>
        </Panel>
      ) : (
        <View style={{ marginTop: 20, gap: 10 }}>
          {entries.map((entry, index) => (
            <Pressable
              key={entry.id}
              accessibilityRole="button"
              accessibilityLabel={`Open sticker ${entry.label ?? "Sticker"}`}
              onPress={() => router.push({ pathname: "/sticker/[id]", params: { id: entry.id } })}
              style={({ pressed }) => [styles.row, pressed && styles.rowPressed]}
            >
              <HistoryTile id={entry.id} index={index} size={54} />
              <View style={{ flex: 1, minWidth: 0 }}>
                <Text style={styles.rowTitle} numberOfLines={1}>
                  {entry.label ?? "Sticker"}
                </Text>
                <Text style={styles.rowMeta} numberOfLines={1}>
                  {recentMeta(entry)}
                </Text>
              </View>
              <View style={styles.rowChip}>
                <ArrowUpRight size={16} color={colors.ink} strokeWidth={2.4} />
              </View>
            </Pressable>
          ))}

          <View style={styles.noteBox}>
            <Text style={styles.noteText}>
              <Text style={styles.noteStrong}>Kept on this phone: </Text>
              history and delete keys never leave the device. Clearing the app&apos;s data removes this list and the
              keys with it, so stickers can&apos;t be deleted from here afterwards.
            </Text>
          </View>

          <View style={{ marginTop: 8 }}>
            <PillButton
              size="md"
              fullWidth
              variant="secondary"
              icon={Plus}
              label="Make another sticker"
              onPress={() => router.dismissTo("/")}
            />
          </View>
        </View>
      )}
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  backButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    minHeight: 44,
    paddingHorizontal: 10,
    paddingLeft: 0,
    marginLeft: -2,
  },
  backText: {
    ...labelMono,
    fontSize: 10.5,
    color: colors.ink,
  },
  emptyCard: {
    marginTop: 20,
    padding: 18,
  },
  row: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    minHeight: 76,
    padding: 11,
    borderRadius: radii.lg,
    borderWidth: BORDER,
    borderColor: colors.ink,
    backgroundColor: colors.paper,
    ...shadows.inkXs,
  },
  rowPressed: {
    transform: [{ translateX: 1 }, { translateY: 1 }],
    opacity: 0.94,
  },
  rowTitle: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.ink,
  },
  rowMeta: {
    ...labelMono,
    fontSize: 9,
    lineHeight: 13,
    color: colors.inkSoft,
    marginTop: 5,
  },
  rowChip: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: BORDER,
    borderColor: colors.ink,
    backgroundColor: colors.cream,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  noteBox: {
    marginTop: 6,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.ink12,
    backgroundColor: colors.paper78,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  noteText: {
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 18,
    color: colors.inkSoft,
  },
  noteStrong: {
    fontFamily: fonts.bold,
    color: colors.ink,
  },
});
