import { useRouter } from "expo-router";
import {
  ArrowUpRight,
  FileUp,
  type LucideIcon,
  Scissors,
  Share2,
  ShieldCheck,
} from "lucide-react-native";
import { ScrollView, StyleSheet, Text, View } from "react-native";
import { SafeAreaView, useSafeAreaInsets } from "react-native-safe-area-context";
import { Composer } from "@/components/home/composer";
import { RecentStrip } from "@/components/home/recent-strip";
import { Backdrop, FloatingStickerTiles } from "@/components/ui/backdrop";
import { BrandMark } from "@/components/ui/brand";
import { PillButton } from "@/components/ui/pill-button";
import { Panel, TagPill } from "@/components/ui/panel";
import { SpecStrip } from "@/components/ui/spec";
import { Body, Kicker, Mono, PosterTitle } from "@/components/ui/typography";
import { BORDER, colors, fonts, radii, shadows } from "@/lib/theme";

const TRUST_POINTS = ["No account", "Auto-delete in 24 h", "Free"] as const;

interface Step {
  number: string;
  title: string;
  body: string;
  icon: LucideIcon;
  tile: string;
}

const STEPS: readonly Step[] = [
  {
    number: "01",
    title: "Add an animation",
    body: "Pick an MP4, WebM, animated GIF or APNG up to 25 MB from your gallery or files — or paste a public link when link extraction is enabled on the server.",
    icon: FileUp,
    tile: colors.butter,
  },
  {
    number: "02",
    title: "We make it fit",
    body: "Your clip is trimmed to at most 10 seconds, squared to 512×512 and encoded as animated WebP under 500 KB. If it can't fit, we say so.",
    icon: Scissors,
    tile: colors.sage,
  },
  {
    number: "03",
    title: "Send it to WhatsApp",
    body: "Add it to your sticker tray as a pack (padded with two animated starters), or share the .webp to a chat. You choose the chat and confirm in WhatsApp.",
    icon: Share2,
    tile: colors.peach,
  },
];

function Bullet({ label, children }: { label: string; children: string }) {
  return (
    <View style={styles.bullet}>
      <View style={styles.bulletDot} />
      <Text style={styles.bulletText}>
        <Text style={styles.bulletStrong}>{label} </Text>
        {children}
      </Text>
    </View>
  );
}

export default function HomeScreen() {
  const router = useRouter();
  const insets = useSafeAreaInsets();

  return (
    <View style={styles.root}>
      <SafeAreaView edges={["top"]} style={styles.safe}>
        <View style={styles.header}>
          <View style={styles.brandRow}>
            <BrandMark size={34} />
            <Text style={styles.brandName} numberOfLines={1} maxFontSizeMultiplier={1.2}>
              Sticker Studio
            </Text>
          </View>
          <PillButton
            size="sm"
            variant="secondary"
            label="Library"
            chip
            chipIcon={ArrowUpRight}
            onPress={() => router.push("/library")}
            accessibilityLabel="Open your sticker library"
          />
        </View>

        <ScrollView
          style={styles.scroll}
          contentContainerStyle={styles.scrollContent}
          showsVerticalScrollIndicator={false}
          keyboardShouldPersistTaps="handled"
          keyboardDismissMode="on-drag"
          automaticallyAdjustKeyboardInsets
        >
          {/* ------------------------------------------------------------ HERO */}
          <View style={styles.hero}>
            <Backdrop />
            <Kicker>FIG. 01 — WHATSAPP STICKER MAKER</Kicker>
            <PosterTitle size={44} lineHeight={42} style={styles.headline}>
              SMALL CLIPS.{"\n"}
              <Text style={{ color: colors.orange }}>BIG REACTIONS.</Text>
            </PosterTitle>

            <View style={styles.specWrap}>
              <SpecStrip />
            </View>

            <Body size={15} style={styles.lede}>
              Turn any MP4, WebM, GIF or APNG into a 512×512 animated sticker under 500 KB. Then send it straight to
              WhatsApp.
            </Body>

            <View style={styles.tags}>
              {TRUST_POINTS.map((point) => (
                <TagPill key={point}>{point}</TagPill>
              ))}
            </View>

            <View style={styles.tilesRow}>
              <FloatingStickerTiles />
              <Mono size={9.5}>512×512 · ANIMATED WEBP</Mono>
            </View>

            <View style={styles.composerWrap}>
              <Composer />
            </View>
          </View>

          {/* ----------------------------------------------------- HOW IT WORKS */}
          <View style={styles.section}>
            <Kicker>HOW IT WORKS</Kicker>
            <PosterTitle size={31} lineHeight={30} style={{ marginTop: 10 }}>
              FROM CAMERA ROLL TO CHAT BUBBLE.
            </PosterTitle>
            <Body size={14} style={{ marginTop: 10 }}>
              No timeline, no keyframes. Pick a clip, let the worker do the math, then share it the way your phone
              allows.
            </Body>

            <View style={styles.stack}>
              {STEPS.map((step) => {
                const Icon = step.icon;
                return (
                  <Panel key={step.number} shadow="inkSm" style={styles.stepCard}>
                    <View style={styles.stepTop}>
                      <View style={[styles.stepNumber, { backgroundColor: step.tile }]}>
                        <Text style={styles.stepNumberText}>{step.number}</Text>
                      </View>
                      <View style={styles.stepIcon}>
                        <Icon size={16} color={colors.inkSoft} strokeWidth={2.1} />
                      </View>
                    </View>
                    <Text style={styles.stepTitle}>{step.title.toUpperCase()}</Text>
                    <Body size={13.5} style={{ marginTop: 6 }}>
                      {step.body}
                    </Body>
                  </Panel>
                );
              })}
            </View>
          </View>

          {/* ------------------------------------------------- LIMITS & PRIVACY */}
          <View style={styles.sectionTight}>
            <Kicker>LIMITS &amp; PRIVACY</Kicker>
            <PosterTitle size={29} lineHeight={28} style={{ marginTop: 10 }}>
              WHAT FITS, WHAT STAYS,{"\n"}
              <Text style={{ color: colors.orange }}>WHAT A PHONE CAN&apos;T DO.</Text>
            </PosterTitle>

            <View style={styles.stack}>
              <Panel shadow="inkXs" style={styles.infoCard}>
                <View style={styles.infoHead}>
                  <View style={[styles.infoIcon, { backgroundColor: colors.butter }]}>
                    <Scissors size={18} color={colors.ink} strokeWidth={2.2} />
                  </View>
                  <Text style={styles.infoTitle}>WHAT FITS</Text>
                </View>
                <View style={{ gap: 9 }}>
                  <Bullet label="Sticker:">512×512 animated WebP, 500 KB or less, 10 seconds or less, loops forever.</Bullet>
                  <Bullet label="Sources:">MP4, WebM, animated GIF or APNG up to 25 MB and 3 minutes. Clips are cut to the length you pick.</Bullet>
                  <Bullet label="Won't work:">still images, audio-only files, or clips that can&apos;t be squeezed under 500 KB.</Bullet>
                </View>
              </Panel>

              <Panel shadow="inkXs" style={styles.infoCard}>
                <View style={styles.infoHead}>
                  <View style={[styles.infoIcon, { backgroundColor: colors.sage }]}>
                    <ShieldCheck size={18} color={colors.ink} strokeWidth={2.2} />
                  </View>
                  <Text style={styles.infoTitle}>WHAT STAYS</Text>
                </View>
                <View style={{ gap: 9 }}>
                  <Bullet label="Temporary:">uploads, extracted media and intermediates are deleted after about 24 hours.</Bullet>
                  <Bullet label="Private by default:">files sit in a private bucket and are only served through short-lived signed links.</Bullet>
                  <Bullet label="Stickers stay">until you delete them on their page. The delete key is issued once and kept on this phone only.</Bullet>
                </View>
              </Panel>

              <View style={styles.talkCard}>
                <View style={styles.infoHead}>
                  <View style={[styles.infoIcon, { backgroundColor: colors.orange }]}>
                    <Share2 size={18} color={colors.ink} strokeWidth={2.2} />
                  </View>
                  <Text style={[styles.infoTitle, { color: colors.paper }]}>STRAIGHT TALK</Text>
                </View>
                <Body size={13.5} color={colors.white85} style={{ marginTop: 12 }}>
                  Sticker Studio can&apos;t send messages from your WhatsApp or add stickers without you. Tray packs open
                  WhatsApp&apos;s own Add confirmation, and shared .webp files go through your phone&apos;s share sheet.
                  You always make the final tap.
                </Body>
              </View>
            </View>
          </View>

          <RecentStrip />

          {/* ------------------------------------------------------------ FOOTER */}
          <View style={[styles.footer, { paddingBottom: Math.max(insets.bottom, 18) + 16 }]}>
            <Text style={styles.footerTitle}>
              STICKER STUDIO<Text style={{ color: colors.orange }}>.</Text>
            </Text>
            <Body size={13} color={colors.white85} style={{ marginTop: 10 }}>
              Turns your own clips and GIFs into 512×512 animated WebP stickers. Sources are deleted after 24 hours;
              finished stickers stick around until you delete them.
            </Body>
            <View style={styles.footerRule} />
            <Mono size={9.5} color={colors.white60}>
              FIG. 01 · 512 × 512 · ≤ 500 KB · ≤ 10 S
            </Mono>
            <Body size={11.5} color={colors.white60} style={{ marginTop: 8, lineHeight: 18 }}>
              Not affiliated with WhatsApp or Meta. You confirm every share, send and tray add inside WhatsApp.
            </Body>
          </View>
        </ScrollView>
      </SafeAreaView>
    </View>
  );
}

const styles = StyleSheet.create({
  root: {
    flex: 1,
    backgroundColor: colors.cream,
  },
  safe: {
    flex: 1,
  },
  header: {
    height: 56,
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    paddingHorizontal: 16,
    backgroundColor: colors.cream,
  },
  brandRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    flexShrink: 1,
  },
  brandName: {
    fontFamily: fonts.extrabold,
    fontSize: 17,
    letterSpacing: -0.5,
    color: colors.ink,
  },
  scroll: {
    flex: 1,
  },
  scrollContent: {
    paddingBottom: 0,
  },
  hero: {
    overflow: "hidden",
    paddingHorizontal: 16,
    paddingTop: 18,
    paddingBottom: 30,
  },
  headline: {
    marginTop: 14,
  },
  specWrap: {
    marginTop: 18,
  },
  lede: {
    marginTop: 14,
  },
  tags: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 14,
  },
  tilesRow: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 12,
    marginTop: 18,
  },
  composerWrap: {
    marginTop: 22,
  },
  section: {
    paddingHorizontal: 16,
    paddingTop: 14,
    paddingBottom: 10,
  },
  sectionTight: {
    paddingHorizontal: 16,
    paddingTop: 22,
    paddingBottom: 10,
  },
  stack: {
    gap: 12,
    marginTop: 18,
  },
  stepCard: {
    padding: 16,
  },
  stepTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
  },
  stepNumber: {
    width: 42,
    height: 42,
    borderRadius: 12,
    borderWidth: BORDER,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.inkXs,
  },
  stepNumberText: {
    fontFamily: fonts.mono,
    fontWeight: "700",
    fontSize: 12.5,
    color: colors.ink,
  },
  stepIcon: {
    width: 34,
    height: 34,
    borderRadius: 10,
    borderWidth: 1,
    borderColor: colors.ink12,
    backgroundColor: colors.cream,
    alignItems: "center",
    justifyContent: "center",
  },
  stepTitle: {
    marginTop: 14,
    fontFamily: fonts.display,
    fontSize: 23,
    lineHeight: 24,
    letterSpacing: 0.3,
    color: colors.ink,
  },
  infoCard: {
    padding: 16,
  },
  infoHead: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginBottom: 12,
  },
  infoIcon: {
    width: 40,
    height: 40,
    borderRadius: 12,
    borderWidth: BORDER,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.inkXs,
  },
  infoTitle: {
    fontFamily: fonts.display,
    fontSize: 21,
    lineHeight: 22,
    letterSpacing: 0.3,
    color: colors.ink,
    flexShrink: 1,
  },
  bullet: {
    flexDirection: "row",
    gap: 9,
  },
  bulletDot: {
    width: 6,
    height: 6,
    backgroundColor: colors.orange,
    marginTop: 7,
    flexShrink: 0,
  },
  bulletText: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 20,
    color: colors.inkSoft,
  },
  bulletStrong: {
    fontFamily: fonts.bold,
    color: colors.ink,
  },
  talkCard: {
    borderRadius: radii.xl,
    borderWidth: BORDER,
    borderColor: colors.ink,
    backgroundColor: colors.ink,
    padding: 16,
    ...shadows.orange,
    borderCurve: "continuous",
  },
  footer: {
    marginTop: 6,
    backgroundColor: colors.ink,
    paddingHorizontal: 20,
    paddingTop: 28,
  },
  footerTitle: {
    fontFamily: fonts.display,
    fontSize: 29,
    lineHeight: 30,
    letterSpacing: 0.4,
    color: colors.paper,
  },
  footerRule: {
    height: 1,
    backgroundColor: colors.white85,
    opacity: 0.18,
    marginTop: 18,
    marginBottom: 14,
  },
});
