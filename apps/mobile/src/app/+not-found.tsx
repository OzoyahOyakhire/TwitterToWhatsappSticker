import { useRouter } from "expo-router";
import { AlertTriangle } from "lucide-react-native";
import { StyleSheet, Text, View } from "react-native";
import { ModuleBar } from "@/components/ui/module-bar";
import { Panel } from "@/components/ui/panel";
import { PillButton } from "@/components/ui/pill-button";
import { ScreenScroll } from "@/components/ui/screen";
import { Body, PosterTitle } from "@/components/ui/typography";
import { BORDER, colors, shadows } from "@/lib/theme";

export default function NotFoundScreen() {
  const router = useRouter();
  return (
    <ScreenScroll>
      <Panel shadow="orange" style={styles.card}>
        <ModuleBar>404 — OFF THE MAP</ModuleBar>
        <View style={styles.iconTile}>
          <AlertTriangle size={21} color={colors.ink} strokeWidth={2.2} />
        </View>
        <PosterTitle size={34} lineHeight={33} style={{ marginTop: 16 }}>
          THIS PAGE ISN&apos;T <Text style={{ color: colors.orange }}>HERE.</Text>
        </PosterTitle>
        <Body size={14} style={{ marginTop: 10 }}>
          The screen may have moved, or the link points somewhere that doesn&apos;t exist. Head back to the studio and
          start from a clip.
        </Body>
        <View style={{ marginTop: 20 }}>
          <PillButton size="lg" fullWidth label="Back to the studio" onPress={() => router.replace("/")} />
        </View>
      </Panel>
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  card: {
    marginTop: 24,
    padding: 18,
  },
  iconTile: {
    width: 48,
    height: 48,
    marginTop: 18,
    borderRadius: 14,
    borderWidth: BORDER,
    borderColor: colors.ink,
    backgroundColor: colors.butter,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.inkXs,
  },
});
