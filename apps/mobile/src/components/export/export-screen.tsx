import { useRouter } from "expo-router";
import {
  AlertTriangle,
  Check,
  LayoutGrid,
  Plus,
  RefreshCw,
  Share2,
  Trash2,
} from "lucide-react-native";
import { useEffect, useState } from "react";
import {
  ActivityIndicator,
  StyleSheet,
  Text,
  useWindowDimensions,
  View,
} from "react-native";
import { STICKER_SPEC, type StickerResponse } from "@whatsapp-sticker/shared/media";
import { BackLink } from "@/components/ui/back-link";
import { ModuleBar } from "@/components/ui/module-bar";
import { Panel } from "@/components/ui/panel";
import { PillButton } from "@/components/ui/pill-button";
import { ScreenScroll } from "@/components/ui/screen";
import { SpecStats } from "@/components/ui/spec";
import { CheckerFrame, StickerPreview } from "@/components/ui/sticker-preview";
import { Body, Kicker, PosterTitle } from "@/components/ui/typography";
import { ApiClientError, deleteSticker, getSticker } from "@/lib/api";
import { deleteLocalSticker, resolveLocalSticker } from "@/lib/files";
import { formatBytes, formatSeconds, formatShortDate } from "@/lib/format";
import { forgetSticker, getOwned, rememberSticker } from "@/lib/history";
import { prepareStickerFile, shareStickerFile } from "@/lib/stickers";
import { BORDER, colors, fonts, labelMono, shadows } from "@/lib/theme";

type LoadState = "loading" | "ready" | "missing" | "error";
type ShareState = "idle" | "sharing" | "shared" | "error";
type DeleteState = "idle" | "confirm" | "deleting" | "deleted";

function LoadingView({ title, message }: { title: string; message: string }) {
  return (
    <Panel shadow="orange" style={styles.card}>
      <Kicker>MODULE 03 — EXPORT</Kicker>
      <PosterTitle size={36} lineHeight={35} style={{ marginTop: 14 }}>
        {title}
      </PosterTitle>
      <View style={styles.loadingRow}>
        <ActivityIndicator size="small" color={colors.orange} />
        <Text style={styles.loadingText}>{message}</Text>
      </View>
    </Panel>
  );
}

export function ExportScreen({ stickerId }: { stickerId: string }) {
  const router = useRouter();
  const { width } = useWindowDimensions();

  const [loadState, setLoadState] = useState<LoadState>("loading");
  const [loadError, setLoadError] = useState<string | null>(null);
  const [sticker, setSticker] = useState<StickerResponse | null>(null);
  const [localUri, setLocalUri] = useState<string | null>(null);
  const [retryTick, setRetryTick] = useState(0);

  const [shareState, setShareState] = useState<ShareState>("idle");
  const [shareMessage, setShareMessage] = useState<string | null>(null);

  const [hasToken, setHasToken] = useState(false);
  const [deleteState, setDeleteState] = useState<DeleteState>("idle");
  const [deleteError, setDeleteError] = useState<string | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    let cancelled = false;

    const load = async () => {
      try {
        const data = await getSticker(stickerId, { signal: controller.signal });
        if (cancelled) return;
        setSticker(data);

        const owned = getOwned(stickerId);
        setHasToken(Boolean(owned?.deleteToken));
        if (owned) {
          rememberSticker({ ...owned, size: data.size, durationSeconds: data.durationSeconds });
        }
        setLoadState("ready");

        // Keep a copy on disk for previews, sharing and tray packs. On the web
        // preview this resolves to the remote signed URL instead.
        try {
          const uri = await resolveLocalSticker({ id: data.id, url: data.url });
          if (!cancelled) setLocalUri(uri);
        } catch {
          if (!cancelled) setLocalUri(data.url);
        }
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiClientError && (error.code === "NOT_FOUND" || error.code === "INVALID_REQUEST")) {
          setLoadState("missing");
          return;
        }
        setLoadError(error instanceof Error ? error.message : "Please try again in a moment.");
        setLoadState("error");
      }
    };

    void load();
    return () => {
      cancelled = true;
      controller.abort();
    };
  }, [stickerId, retryTick]);

  const goBack = () => {
    if (router.canGoBack()) router.back();
    else router.replace("/library");
  };
  const goHome = () => router.dismissTo("/");

  function handleRetry() {
    setLoadState("loading");
    setLoadError(null);
    setSticker(null);
    setLocalUri(null);
    setShareState("idle");
    setShareMessage(null);
    setDeleteState("idle");
    setDeleteError(null);
    setRetryTick((tick) => tick + 1);
  }

  async function handleShare() {
    if (!sticker || shareState === "sharing") return;
    setShareState("sharing");
    setShareMessage(null);
    try {
      let uri = localUri;
      if (!uri) {
        uri = await prepareStickerFile(sticker);
        setLocalUri(uri);
      }
      const outcome = await shareStickerFile({ id: sticker.id, localUri: uri });
      setShareState(outcome.ok ? "shared" : "error");
      setShareMessage(outcome.message);
    } catch {
      setShareState("error");
      setShareMessage("Couldn't get the sticker file ready to share. Check your connection and try again.");
    }
  }

  async function handleDelete() {
    const token = getOwned(stickerId)?.deleteToken;
    if (!token) {
      setHasToken(false);
      setDeleteState("idle");
      return;
    }
    setDeleteState("deleting");
    setDeleteError(null);
    try {
      await deleteSticker(stickerId, token);
      forgetSticker(stickerId);
      deleteLocalSticker(stickerId);
      setLocalUri(null);
      setDeleteState("deleted");
    } catch (error) {
      if (error instanceof ApiClientError && error.code === "NOT_FOUND") {
        // Already gone on the server — treat as deleted.
        forgetSticker(stickerId);
        deleteLocalSticker(stickerId);
        setLocalUri(null);
        setDeleteState("deleted");
        return;
      }
      setDeleteState("confirm");
      setDeleteError(
        error instanceof ApiClientError && error.code === "FORBIDDEN"
          ? "This phone's delete key didn't match, so the sticker wasn't removed."
          : error instanceof Error
            ? error.message
            : "The sticker couldn't be deleted. Please try again.",
      );
    }
  }

  // ---- Loading -----------------------------------------------------------------------
  if (loadState === "loading") {
    return (
      <ScreenScroll>
        <BackLink label="Back" onPress={goBack} />
        <View style={{ marginTop: 8 }}>
          <LoadingView
            title="SEND IT TO WHATSAPP."
            message="Fetching the sticker file and getting it ready to share…"
          />
        </View>
      </ScreenScroll>
    );
  }

  // ---- Missing / error ----------------------------------------------------------------
  if (loadState === "missing" || loadState === "error" || !sticker) {
    const missing = loadState === "missing";
    return (
      <ScreenScroll>
        <BackLink label="Back" onPress={goBack} />
        <Panel shadow="orange" style={[styles.card, { marginTop: 8 }]}>
          <ModuleBar>MODULE 03 — EXPORT</ModuleBar>
          <View style={[styles.iconTile, { backgroundColor: colors.butter, marginTop: 18 }]}>
            <AlertTriangle size={21} color={colors.ink} strokeWidth={2.2} />
          </View>
          <PosterTitle size={33} lineHeight={32} style={{ marginTop: 16 }}>
            {missing ? (
              <>
                THIS STICKER ISN&apos;T <Text style={{ color: colors.orange }}>HERE ANYMORE.</Text>
              </>
            ) : (
              <>
                WE COULDN&apos;T LOAD <Text style={{ color: colors.orange }}>THIS STICKER.</Text>
              </>
            )}
          </PosterTitle>
          <Body size={14} style={{ marginTop: 10 }}>
            {missing
              ? "It may have been deleted by its creator, or the link is wrong. Stickers live only until they're removed."
              : (loadError ?? "Please try again in a moment.")}
          </Body>
          <View style={{ marginTop: 20, gap: 10 }}>
            {!missing ? (
              <PillButton size="lg" fullWidth label="Try again" chipIcon={RefreshCw} onPress={handleRetry} />
            ) : null}
            <PillButton
              size="lg"
              fullWidth
              variant={missing ? "primary" : "secondary"}
              label="Make a sticker"
              onPress={goHome}
            />
          </View>
        </Panel>
      </ScreenScroll>
    );
  }

  // ---- Deleted ------------------------------------------------------------------------
  if (deleteState === "deleted") {
    return (
      <ScreenScroll>
        <BackLink label="Back" onPress={goBack} />
        <View style={{ marginTop: 8 }}>
          <Panel style={styles.deletedCard} shadow="orange">
            <Kicker color={colors.white60} squareColor={colors.orange}>
              AFTERCARE
            </Kicker>
            <PosterTitle size={34} lineHeight={33} color={colors.paper} style={{ marginTop: 12 }}>
              STICKER <Text style={{ color: colors.orange }}>DELETED.</Text>
            </PosterTitle>
            <Body size={14} color="rgba(255, 253, 248, 0.72)" style={{ marginTop: 8 }}>
              Its link and file no longer work. Nobody can open it now.
            </Body>
            <View style={{ marginTop: 20 }}>
              <PillButton size="md" fullWidth variant="secondary" label="Make a new sticker" onPress={goHome} />
            </View>
          </Panel>
        </View>
      </ScreenScroll>
    );
  }

  // ---- Ready --------------------------------------------------------------------------
  const contentWidth = Math.min(width, 560) - 32;
  const frameSize = Math.min(240, Math.max(188, contentWidth - 35));
  const previewSize = frameSize - 48;
  const previewUri = localUri ?? sticker.url;
  const sizePercentText = `${Math.min(100, Math.round((sticker.size / STICKER_SPEC.maxBytes) * 100))}% of the limit`;
  const sharing = shareState === "sharing";

  return (
    <ScreenScroll>
      <BackLink label="Back" onPress={goBack} />

      <View style={{ marginTop: 8 }}>
        <Kicker>MODULE 03 — EXPORT</Kicker>
        <PosterTitle size={40} lineHeight={39} style={{ marginTop: 12 }}>
          HAND IT <Text style={{ color: colors.orange }}>OVER.</Text>
        </PosterTitle>
        <Body size={14} style={{ marginTop: 10 }}>
          Add it to your WhatsApp sticker tray as a mini pack, or share the .webp to a chat. You always confirm — and
          press send — inside WhatsApp.
        </Body>
      </View>

      {/* Preview */}
      <Panel shadow="inkSm" style={styles.previewCard}>
        <View style={styles.previewHead}>
          <Text style={styles.previewHeadText}>YOUR STICKER</Text>
          <Text style={styles.previewHeadMuted}>LOOPS FOREVER · SILENT</Text>
        </View>

        <View style={{ alignItems: "center", marginTop: 14 }}>
          <CheckerFrame size={frameSize} radius={20} shadow="inkSm">
            <StickerPreview uri={previewUri} size={previewSize} radius={14} />
          </CheckerFrame>
        </View>

        <View style={{ marginTop: 16 }}>
          <SpecStats size={sticker.size} durationSeconds={sticker.durationSeconds} />
        </View>

        <Body size={12} style={{ marginTop: 12 }}>
          {`Animated WebP · ${formatBytes(sticker.size)} (limit ${formatBytes(STICKER_SPEC.maxBytes)}) · ${formatSeconds(sticker.durationSeconds)} long · ${sizePercentText} · made ${formatShortDate(sticker.createdAt)}. Stays online until you delete it.`}
        </Body>
      </Panel>

      {/* Hand-off actions */}
      <Panel shadow="orange" style={[styles.card, { marginTop: 16 }]}>
        <View style={styles.handoffHead}>
          <View style={{ flex: 1, minWidth: 0 }}>
            <PosterTitle size={27} lineHeight={27}>
              TWO WAYS <Text style={{ color: colors.orange }}>IN.</Text>
            </PosterTitle>
            <Body size={13} style={{ marginTop: 6 }}>
              Pick what fits. The tray keeps your sticker one tap away in chats; sharing hands it to any app.
            </Body>
          </View>
          <View style={[styles.iconTile, { backgroundColor: colors.butter }]}>
            <Share2 size={19} color={colors.ink} strokeWidth={2.2} />
          </View>
        </View>

        <View style={styles.trayBlock}>
          <View style={styles.trayLabelRow}>
            <Kicker squareColor={colors.orange}>BEST FOR CHATS</Kicker>
          </View>
          <PillButton
            size="lg"
            fullWidth
            icon={LayoutGrid}
            label="Add to tray"
            onPress={() => router.push({ pathname: "/tray/[id]", params: { id: sticker.id } })}
            testID="add-to-tray"
          />
          <Text style={styles.actionNote}>
            Builds a 3-sticker pack — your sticker plus two animated starters — and opens WhatsApp&apos;s Add screen.
          </Text>
        </View>

        <View style={styles.dividerRow}>
          <View style={styles.dividerLine} />
          <Text style={styles.dividerText}>OR SHARE THE .WEBP</Text>
          <View style={styles.dividerLine} />
        </View>

        <View>
          <PillButton
            size="lg"
            fullWidth
            variant="secondary"
            icon={shareState === "shared" ? Check : Share2}
            label={sharing ? "Opening share sheet…" : "Share or save .webp"}
            disabled={sharing}
            onPress={() => void handleShare()}
            testID="share-sticker"
          />
          <Text style={styles.actionNote}>
            Opens your phone&apos;s share sheet with the .webp attached so you can send it to WhatsApp, save it to
            Files, or hand it to any other app.
          </Text>
        </View>

        {shareMessage ? (
          <View style={[styles.shareStatus, shareState === "shared" ? styles.shareOk : styles.shareBad]}>
            <Text style={styles.shareStatusText}>{shareMessage}</Text>
          </View>
        ) : null}

        <View style={styles.honestNote}>
          <AlertTriangle size={15} color={colors.orange} strokeWidth={2.2} style={{ marginTop: 1 }} />
          <Text style={styles.honestText}>
            No auto-send, no silent installs. Sticker Studio can&apos;t message from your WhatsApp. Tray packs go
            through WhatsApp&apos;s own Add confirmation, and how shared files appear in a chat is up to WhatsApp.
          </Text>
        </View>
      </Panel>

      {/* Aftercare */}
      <Panel shadow="inkXs" style={[styles.card, { marginTop: 16 }]}>
        <Text style={styles.careTitle}>Done with this sticker?</Text>
        <Body size={13} style={{ marginTop: 4 }}>
          Deleting removes the file and its link for good.
        </Body>

        {hasToken && deleteState === "idle" ? (
          <View style={{ marginTop: 14, alignSelf: "flex-start" }}>
            <PillButton
              size="sm"
              variant="secondary"
              icon={Trash2}
              label="Delete sticker"
              onPress={() => {
                setDeleteState("confirm");
                setDeleteError(null);
              }}
              testID="delete-sticker"
            />
          </View>
        ) : null}

        {!hasToken ? (
          <Text style={styles.careNote}>
            Only the phone that made this sticker can delete it — its one-time delete key isn&apos;t saved on this
            device. The sticker stays until its creator removes it.
          </Text>
        ) : null}

        {deleteState === "confirm" || deleteState === "deleting" ? (
          <View style={styles.confirmBox}>
            <Text style={styles.confirmTitle}>Delete this sticker permanently?</Text>
            <Body size={13} style={{ marginTop: 4 }}>
              The download link, tray pack files and preview stop working. This can&apos;t be undone.
            </Body>
            {deleteError ? (
              <Text style={styles.confirmError} accessibilityRole="alert">
                {deleteError}
              </Text>
            ) : null}
            <View style={styles.confirmActions}>
              <PillButton
                size="sm"
                variant="danger"
                icon={Trash2}
                label={deleteState === "deleting" ? "Deleting…" : "Delete permanently"}
                disabled={deleteState === "deleting"}
                onPress={() => void handleDelete()}
                testID="confirm-delete"
              />
              <PillButton
                size="sm"
                variant="secondary"
                label="Keep it"
                disabled={deleteState === "deleting"}
                onPress={() => {
                  setDeleteState("idle");
                  setDeleteError(null);
                }}
              />
            </View>
          </View>
        ) : null}

        <View style={styles.careRule} />
        <View style={{ marginTop: 12 }}>
          <PillButton size="sm" variant="ghost" icon={Plus} label="Make another sticker" onPress={goHome} />
        </View>
      </Panel>
    </ScreenScroll>
  );
}

const styles = StyleSheet.create({
  card: {
    padding: 18,
  },
  iconTile: {
    width: 46,
    height: 46,
    borderRadius: 14,
    borderWidth: BORDER,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
    ...shadows.inkXs,
  },
  loadingRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    marginTop: 20,
  },
  loadingText: {
    flex: 1,
    fontFamily: fonts.bold,
    fontSize: 14,
    lineHeight: 20,
    color: colors.ink,
  },
  deletedCard: {
    padding: 18,
    borderColor: colors.ink,
    backgroundColor: colors.ink,
  },
  previewCard: {
    marginTop: 18,
    padding: 16,
  },
  previewHead: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 10,
  },
  previewHeadText: {
    ...labelMono,
    fontSize: 9.5,
    color: colors.ink,
  },
  previewHeadMuted: {
    ...labelMono,
    fontSize: 9,
    color: colors.inkMute,
    flexShrink: 1,
  },
  handoffHead: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 12,
  },
  trayBlock: {
    marginTop: 18,
  },
  trayLabelRow: {
    marginBottom: 8,
  },
  actionNote: {
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 18,
    color: colors.inkSoft,
    marginTop: 8,
  },
  dividerRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    marginVertical: 16,
  },
  dividerLine: {
    flex: 1,
    height: 1,
    backgroundColor: colors.ink12,
  },
  dividerText: {
    ...labelMono,
    fontSize: 9,
    color: colors.inkMute,
  },
  shareStatus: {
    marginTop: 14,
    borderRadius: 14,
    borderWidth: BORDER,
    borderColor: colors.ink,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  shareOk: {
    backgroundColor: colors.sageTint,
  },
  shareBad: {
    backgroundColor: colors.peachTint,
  },
  shareStatusText: {
    fontFamily: fonts.semibold,
    fontSize: 13,
    lineHeight: 19,
    color: colors.ink,
  },
  honestNote: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 9,
    marginTop: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.ink16,
    borderLeftWidth: 3,
    borderLeftColor: colors.orange,
    backgroundColor: colors.cream,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  honestText: {
    flex: 1,
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 18,
    color: colors.inkSoft,
  },
  careTitle: {
    fontFamily: fonts.bold,
    fontSize: 15,
    color: colors.ink,
  },
  careNote: {
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 18,
    color: colors.inkSoft,
    marginTop: 10,
  },
  confirmBox: {
    marginTop: 14,
    borderRadius: 16,
    borderWidth: BORDER,
    borderColor: colors.ink,
    backgroundColor: colors.peachTint,
    padding: 14,
  },
  confirmTitle: {
    fontFamily: fonts.bold,
    fontSize: 14,
    color: colors.ink,
  },
  confirmError: {
    fontFamily: fonts.bold,
    fontSize: 13,
    lineHeight: 19,
    color: colors.ink,
    marginTop: 8,
  },
  confirmActions: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 14,
  },
  careRule: {
    height: 1,
    backgroundColor: colors.ink12,
    marginTop: 16,
  },
});
