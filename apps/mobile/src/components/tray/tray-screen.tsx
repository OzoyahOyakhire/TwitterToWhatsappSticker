import { Image } from "expo-image";
import { useRouter } from "expo-router";
import { AlertTriangle, ArrowRight, Check, X } from "lucide-react-native";
import { useCallback, useEffect, useState } from "react";
import {
  ActivityIndicator,
  AppState,
  Platform,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { ModuleBar } from "@/components/ui/module-bar";
import { IconButton, PillButton } from "@/components/ui/pill-button";
import { ScreenScroll } from "@/components/ui/screen";
import { CheckerFrame, StickerPreview } from "@/components/ui/sticker-preview";
import { PosterTitle } from "@/components/ui/typography";
import { stickerDownloadUrl } from "@/lib/api";
import { localStickerUri } from "@/lib/files";
import { getOwned } from "@/lib/history";
import { packIdentifierFor, packNameFor } from "@/lib/pack";
import { BORDER, colors, fonts, labelMono, radii, shadows } from "@/lib/theme";
import { addStickerToWhatsAppTray, getWhatsAppStatus, hasNativeStickerBridge, isPackAdded } from "@/lib/tray";
import type { NativeWhatsAppStatus } from "../../../modules/whatsapp-stickers";

const TRAY_ICON: number = require("@/assets/stickers/tray-icon.png");

const STARTERS = [
  { key: "laugh", label: "STARTER 01", source: require("@/assets/stickers/starter-laugh.webp") as number },
  { key: "spark", label: "STARTER 02", source: require("@/assets/stickers/starter-spark.webp") as number },
] as const;

const STEPS = [
  {
    number: "01",
    title: "Sticker Studio hands it over",
    body: "The pack files are prepared on this phone and WhatsApp's own Add screen opens.",
  },
  {
    number: "02",
    title: "You tap Add",
    body: "WhatsApp previews the pack and its stickers first. Nothing is installed until you confirm.",
  },
  {
    number: "03",
    title: "Find it in any chat",
    body: "Open the emoji / sticker panel in a chat and scroll to your new pack.",
  },
] as const;

function AssetPreview({ source, size }: { source: number; size: number }) {
  return (
    <Image
      source={source}
      style={{ width: size, height: size, borderRadius: 11 }}
      contentFit="contain"
      autoplay
      useAppleWebpCodec={false}
      transition={0}
      cachePolicy="memory"
      accessibilityLabel="Animated starter sticker preview"
    />
  );
}

function Callout({
  tone,
  title,
  children,
}: {
  tone: "info" | "warn" | "ok";
  title?: string;
  children: string;
}) {
  const palette =
    tone === "ok"
      ? { background: colors.sageTint, icon: colors.ink }
      : tone === "warn"
        ? { background: colors.butterTint, icon: colors.orange }
        : { background: colors.sand, icon: colors.ink };
  return (
    <View style={[styles.callout, { backgroundColor: palette.background }]} accessibilityRole="alert">
      {tone === "ok" ? (
        <View style={styles.okIcon}>
          <Check size={14} color={colors.ink} strokeWidth={3} />
        </View>
      ) : (
        <AlertTriangle size={16} color={palette.icon} strokeWidth={2.2} style={{ marginTop: 1 }} />
      )}
      <View style={{ flex: 1, minWidth: 0 }}>
        {title ? <Text style={styles.calloutTitle}>{title}</Text> : null}
        <Text style={styles.calloutText}>{children}</Text>
      </View>
    </View>
  );
}

export function TrayScreen({ stickerId }: { stickerId: string }) {
  const router = useRouter();
  const { width } = useWindowDimensions();
  const isWeb = Platform.OS === "web";
  // Expo Go doesn't include our local WhatsAppStickers module (only custom builds do).
  const nativeBridge = hasNativeStickerBridge();
  const traySupported = !isWeb && nativeBridge;

  const [label] = useState<string | null>(() => getOwned(stickerId)?.label ?? null);
  const identifier = packIdentifierFor(stickerId);
  const packName = packNameFor(label);

  const [status, setStatus] = useState<NativeWhatsAppStatus | null>(null);
  const [added, setAdded] = useState(false);
  const [checking, setChecking] = useState(false);
  const [opened, setOpened] = useState(false);
  const [phase, setPhase] = useState<"idle" | "opening">("idle");
  const [outcome, setOutcome] = useState<{ tone: "ok" | "error"; text: string } | null>(null);

  const userUri = localStickerUri(stickerId) ?? stickerDownloadUrl(stickerId);
  const installed = Boolean(status && (status.whatsappInstalled || status.businessInstalled));

  const refresh = useCallback(
    async (showSpinner = false) => {
      if (showSpinner) setChecking(true);
      try {
        const next = await getWhatsAppStatus();
        setStatus(next);
        const hasWhatsApp = next.whatsappInstalled || next.businessInstalled;
        if (hasWhatsApp) {
          const inTray = await isPackAdded(identifier);
          setAdded(inTray);
        } else {
          setAdded(false);
        }
      } catch {
        setStatus({ whatsappInstalled: false, businessInstalled: false, authority: "" });
      } finally {
        if (showSpinner) setChecking(false);
      }
    },
    [identifier],
  );

  useEffect(() => {
    let cancelled = false;
    getWhatsAppStatus()
      .then(async (next) => {
        if (cancelled) return;
        setStatus(next);
        if (next.whatsappInstalled || next.businessInstalled) {
          const inTray = await isPackAdded(identifier);
          if (!cancelled) setAdded(inTray);
        } else {
          setAdded(false);
        }
      })
      .catch(() => {
        if (!cancelled) setStatus({ whatsappInstalled: false, businessInstalled: false, authority: "" });
      });
    return () => {
      cancelled = true;
    };
  }, [identifier]);

  // When the user comes back from WhatsApp, ask the tray whether the pack landed.
  useEffect(() => {
    const subscription = AppState.addEventListener("change", (state) => {
      if (state !== "active") return;
      void refresh();
      if (!isWeb && Platform.OS === "ios" && opened) {
        setOutcome({
          tone: "ok",
          text: "Welcome back. If WhatsApp showed your pack, you're all set — on iPhone we can't check the tray automatically.",
        });
      }
    });
    return () => subscription.remove();
  }, [refresh, opened, isWeb]);

  const close = () => {
    if (router.canGoBack()) router.back();
    else router.replace({ pathname: "/sticker/[id]", params: { id: stickerId } });
  };

  async function handleAdd() {
    if (phase === "opening") return;
    setPhase("opening");
    setOutcome(null);
    try {
      const { result } = await addStickerToWhatsAppTray({ id: stickerId, label });
      if (result.ok) {
        setOpened(true);
        setOutcome({
          tone: "ok",
          text:
            Platform.OS === "ios"
              ? "WhatsApp is opening. Tap Add in its confirmation to finish."
              : "WhatsApp is opening. Tap Add in its confirmation — come back here and we'll check your tray.",
        });
      } else {
        setOutcome({ tone: "error", text: result.message || "Couldn't open WhatsApp. Please try again." });
      }
    } catch {
      setOutcome({ tone: "error", text: "Couldn't prepare the sticker pack. Please try again." });
    } finally {
      setPhase("idle");
    }
  }

  const contentWidth = Math.min(width, 560) - 32;
  const cardInner = contentWidth - 3 - 28;
  const tile = Math.max(72, Math.min(112, Math.floor((cardInner - 16) / 3)));
  const preview = tile - 22;
  const canOpen = installed && traySupported;

  return (
    <ScreenScroll>
      <View style={styles.topRow}>
        <View style={{ flex: 1 }}>
          <ModuleBar>MODULE 04 — TRAY PACK</ModuleBar>
        </View>
        <IconButton icon={X} accessibilityLabel="Close tray pack screen" onPress={close} size={38} tone="paper" />
      </View>

      {added ? (
        <View style={{ marginTop: 14 }}>
          <Callout tone="ok" title="IN YOUR WHATSAPP TRAY">
            {`Open WhatsApp → any chat → sticker panel → look for "${packName}".`}
          </Callout>
        </View>
      ) : null}

      <View style={{ marginTop: 16 }}>
        <PosterTitle size={38} lineHeight={37}>
          ADD IT TO THE <Text style={{ color: colors.orange }}>TRAY.</Text>
        </PosterTitle>
        <Text style={styles.lede}>
          WhatsApp groups stickers into packs of 3–30, all animated or all static. Yours gets two animated starter
          stickers so it&apos;s a full pack from day one.
        </Text>
      </View>

      {/* What goes into the pack */}
      <View style={styles.packCard}>
        <View style={styles.packHead}>
          <Text style={styles.packHeadText}>YOUR PACK</Text>
          <Text style={styles.packHeadMuted}>3 ANIMATED · 512×512</Text>
        </View>

        <View style={styles.tilesRow}>
          <View style={{ width: tile, alignItems: "center", gap: 6 }}>
            <CheckerFrame size={tile} radius={14} shadow="inkXs">
              <StickerPreview uri={userUri} size={preview} radius={11} />
            </CheckerFrame>
            <Text style={styles.tileLabel}>YOUR STICKER</Text>
          </View>
          {STARTERS.map((starter) => (
            <View key={starter.key} style={{ width: tile, alignItems: "center", gap: 6 }}>
              <CheckerFrame size={tile} radius={14} shadow="inkXs">
                <AssetPreview source={starter.source} size={preview} />
              </CheckerFrame>
              <Text style={styles.tileLabel}>{starter.label}</Text>
            </View>
          ))}
        </View>

        <View style={styles.packBox}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <Text style={styles.packLabel}>PACK NAME</Text>
            <Text style={styles.packName}>{packName}</Text>
            <Text style={styles.packSub}>EACH ≤ 500 KB · TRAY ICON 96×96</Text>
          </View>
          <Image
            source={TRAY_ICON}
            style={styles.trayIcon}
            contentFit="contain"
            accessibilityLabel="Pack tray icon"
          />
        </View>
      </View>

      {/* How the hand-off works */}
      <View style={styles.stepsBox}>
        {STEPS.map((step) => (
          <View key={step.number} style={styles.stepRow}>
            <Text style={styles.stepNumber}>{step.number}</Text>
            <View style={{ flex: 1, minWidth: 0 }}>
              <Text style={styles.stepTitle}>{step.title}</Text>
              <Text style={styles.stepBody}>{step.body}</Text>
            </View>
          </View>
        ))}
      </View>

      {/* Availability */}
      {isWeb ? (
        <View style={{ marginTop: 16 }}>
          <Callout tone="info" title="APP FEATURE">
            Tray packs live in the Sticker Studio app for Android and iPhone. This browser preview can&apos;t open
            WhatsApp&apos;s Add screen — share the .webp from the sticker page instead.
          </Callout>
        </View>
      ) : !nativeBridge ? (
        <View style={{ marginTop: 16 }}>
          <Callout tone="info" title="EXPO GO PREVIEW">
            Tray packs need the installed Sticker Studio app — Expo Go can&apos;t add packs to WhatsApp. Everything
            else works here: pick a clip, make your sticker, and share or save the .webp.
          </Callout>
        </View>
      ) : status === null ? (
        <View style={styles.checkingRow}>
          <ActivityIndicator size="small" color={colors.orange} />
          <Text style={styles.checkingText}>Checking for WhatsApp on this phone…</Text>
        </View>
      ) : !installed ? (
        <View style={{ marginTop: 16, gap: 10 }}>
          <Callout tone="warn" title="WHATSAPP NOT FOUND">
            Install WhatsApp or WhatsApp Business on this phone, then check again. Sticker Studio hands the pack
            straight to WhatsApp&apos;s Add screen.
          </Callout>
          <View style={{ alignSelf: "flex-start" }}>
            <PillButton
              size="sm"
              variant="secondary"
              label={checking ? "Checking…" : "Check again"}
              disabled={checking || phase === "opening"}
              onPress={() => void refresh(true)}
            />
          </View>
        </View>
      ) : null}

      {/* Primary action */}
      <View style={{ marginTop: 20 }}>
        <PillButton
          size="lg"
          fullWidth
          label={phase === "opening" ? "Preparing pack…" : added ? "Open WhatsApp again" : "Add to WhatsApp"}
          chip
          chipSpinner={phase === "opening"}
          chipIcon={added ? Check : ArrowRight}
          disabled={!canOpen || phase === "opening"}
          onPress={() => void handleAdd()}
          testID="open-whatsapp-tray"
        />
        <Text style={styles.ctaNote}>
          WhatsApp shows the pack and its 3 stickers first — nothing is added until you tap Add there. Sticker Studio
          can&apos;t add stickers silently.
        </Text>

        {outcome ? (
          <View style={{ marginTop: 12 }}>
            <Callout tone={outcome.tone === "ok" ? "ok" : "warn"}>{outcome.text}</Callout>
          </View>
        ) : null}

        <View style={{ marginTop: 12 }}>
          <PillButton size="md" fullWidth variant="secondary" label="Back to sticker" onPress={close} />
        </View>

        <Text style={styles.packId}>{`PACK ID · ${identifier}`}</Text>
      </View>
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  topRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
  },
  lede: {
    marginTop: 10,
    fontFamily: fonts.regular,
    fontSize: 14,
    lineHeight: 21,
    color: colors.inkSoft,
  },
  packCard: {
    marginTop: 18,
    borderRadius: radii.xl,
    borderWidth: BORDER,
    borderColor: colors.ink,
    backgroundColor: colors.paper,
    padding: 14,
    ...shadows.inkSm,
    borderCurve: "continuous",
  },
  packHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  packHeadText: {
    ...labelMono,
    fontSize: 9.5,
    color: colors.ink,
  },
  packHeadMuted: {
    ...labelMono,
    fontSize: 8.5,
    color: colors.inkMute,
    flexShrink: 1,
  },
  tilesRow: {
    flexDirection: "row",
    justifyContent: "center",
    gap: 8,
    marginTop: 14,
  },
  tileLabel: {
    ...labelMono,
    fontSize: 8,
    lineHeight: 11,
    color: colors.inkSoft,
    textAlign: "center",
  },
  packBox: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginTop: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.ink12,
    backgroundColor: colors.cream,
    padding: 12,
  },
  packLabel: {
    ...labelMono,
    fontSize: 8.5,
    color: colors.inkMute,
  },
  packName: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    lineHeight: 19,
    color: colors.ink,
    marginTop: 3,
  },
  packSub: {
    ...labelMono,
    fontSize: 8,
    lineHeight: 12,
    color: colors.inkSoft,
    marginTop: 5,
  },
  trayIcon: {
    width: 36,
    height: 36,
    borderRadius: 10,
    borderWidth: BORDER,
    borderColor: colors.ink,
    backgroundColor: colors.butter,
    flexShrink: 0,
  },
  stepsBox: {
    marginTop: 16,
    gap: 10,
    borderRadius: radii.lg,
    borderWidth: 1,
    borderColor: colors.ink12,
    backgroundColor: colors.paper78,
    padding: 14,
  },
  stepRow: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
  },
  stepNumber: {
    width: 22,
    fontFamily: fonts.mono,
    fontWeight: "700",
    fontSize: 11,
    lineHeight: 18,
    color: colors.orange,
  },
  stepTitle: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    lineHeight: 19,
    color: colors.ink,
  },
  stepBody: {
    marginTop: 2,
    fontFamily: fonts.regular,
    fontSize: 12.5,
    lineHeight: 18.5,
    color: colors.inkSoft,
  },
  callout: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 9,
    borderRadius: 14,
    borderWidth: BORDER,
    borderColor: colors.ink,
    paddingHorizontal: 12,
    paddingVertical: 10,
  },
  okIcon: {
    width: 22,
    height: 22,
    borderRadius: 7,
    backgroundColor: colors.sage,
    borderWidth: 1,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
    marginTop: 1,
    flexShrink: 0,
  },
  calloutTitle: {
    ...labelMono,
    fontSize: 9.5,
    lineHeight: 14,
    color: colors.ink,
    marginBottom: 3,
  },
  calloutText: {
    fontFamily: fonts.semibold,
    fontSize: 12.5,
    lineHeight: 18.5,
    color: colors.ink,
  },
  checkingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 9,
    marginTop: 16,
  },
  checkingText: {
    fontFamily: fonts.semibold,
    fontSize: 12.5,
    color: colors.inkSoft,
    flexShrink: 1,
  },
  ctaNote: {
    marginTop: 10,
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 18,
    color: colors.inkSoft,
  },
  packId: {
    ...labelMono,
    fontSize: 8.5,
    lineHeight: 13,
    color: colors.inkMute,
    marginTop: 14,
    textAlign: "center",
  },
});
