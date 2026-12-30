import { useRouter } from "expo-router";
import { AlertTriangle, Check, Plus, RefreshCw } from "lucide-react-native";
import { useEffect, useState, type ReactNode } from "react";
import { ActivityIndicator, StyleSheet, Text, View } from "react-native";
import { STICKER_SPEC, type ConversionDto, type JobResponse, type StickerDto } from "@whatsapp-sticker/shared/media";
import { BackLink } from "@/components/ui/back-link";
import { ModuleBar } from "@/components/ui/module-bar";
import { Panel } from "@/components/ui/panel";
import { PillButton } from "@/components/ui/pill-button";
import { ProgressBar } from "@/components/ui/progress-bar";
import { ScreenScroll } from "@/components/ui/screen";
import { SpecStats } from "@/components/ui/spec";
import { CheckerFrame, StickerPreview } from "@/components/ui/sticker-preview";
import { Body, Kicker, PosterTitle } from "@/components/ui/typography";
import { ApiClientError, getJob } from "@/lib/api";
import { friendlyJobError } from "@/lib/errors";
import { resolveLocalSticker } from "@/lib/files";
import { formatBytes, formatSeconds, sizePercentUsed } from "@/lib/format";
import { getOwned, recallJobLabel, rememberSticker } from "@/lib/history";
import { BORDER, colors, fonts, labelMono, radii, shadows } from "@/lib/theme";

const PROCESS_MESSAGES = [
  "Reading the frames…",
  "Squaring it to 512×512…",
  "Trimming to the good part…",
  "Squeezing it under 500 KB…",
  "Checking the animation…",
] as const;

const POLL_INTERVAL_MS = 1500;

function isActiveStatus(status: string | undefined): boolean {
  return status === "pending" || status === "queued" || status === "processing";
}

function useGoHome() {
  const router = useRouter();
  return () => router.dismissTo("/");
}

function IconTile({ tone, children }: { tone: "butter" | "peach"; children: ReactNode }) {
  return <View style={[styles.iconTile, { backgroundColor: tone === "butter" ? colors.butter : colors.peach }]}>{children}</View>;
}

function MetaChip({ label, value }: { label: string; value: string }) {
  return (
    <View style={styles.metaChip}>
      <Text style={styles.metaChipLabel}>{label.toUpperCase()}</Text>
      <Text style={styles.metaChipValue} numberOfLines={1}>
        {value}
      </Text>
    </View>
  );
}

function StepRow({
  index,
  title,
  state,
}: {
  index: number;
  title: string;
  state: "done" | "active" | "todo";
}) {
  const done = state === "done";
  const active = state === "active";
  return (
    <View
      style={[
        styles.stepRow,
        done ? styles.stepRowDone : active ? styles.stepRowActive : styles.stepRowTodo,
      ]}
    >
      <View
        style={[
          styles.stepChip,
          done ? { backgroundColor: colors.sage } : active ? { backgroundColor: colors.orange } : { backgroundColor: colors.sand },
        ]}
      >
        {done ? (
          <Check size={13} color={colors.ink} strokeWidth={2.8} />
        ) : active ? (
          <ActivityIndicator size="small" color={colors.ink} />
        ) : (
          <Text style={styles.stepChipText}>{`0${index + 1}`}</Text>
        )}
      </View>
      <Text style={[styles.stepRowText, active && { color: colors.paper }]}>{title.toUpperCase()}</Text>
    </View>
  );
}

function LimitsList() {
  const items = [
    { label: "Sticker:", text: "512×512 animated WebP, 500 KB or less, 10 seconds or less." },
    { label: "Sources:", text: "MP4, WebM, animated GIF or APNG up to 25 MB and 3 minutes." },
    { label: "Won't work:", text: "still images, audio-only files, or clips that can't fit under 500 KB." },
  ];
  return (
    <View style={styles.limitsBox}>
      <Kicker>WHAT FITS</Kicker>
      <View style={{ gap: 6, marginTop: 8 }}>
        {items.map((item) => (
          <Text key={item.label} style={styles.limitsText}>
            <Text style={styles.limitsStrong}>{item.label} </Text>
            {item.text}
          </Text>
        ))}
      </View>
    </View>
  );
}

function CompletedView({
  conversion,
  sticker,
  label,
  onNewSticker,
}: {
  conversion: ConversionDto;
  sticker: StickerDto;
  label: string | null;
  onNewSticker: () => void;
}) {
  const router = useRouter();
  const [previewUri, setPreviewUri] = useState<string>(sticker.url);

  // Cache the WebP on disk for offline previews, sharing and tray packs.
  useEffect(() => {
    let cancelled = false;
    resolveLocalSticker({ id: sticker.id, url: sticker.url })
      .then((uri) => {
        if (!cancelled) setPreviewUri(uri);
      })
      .catch(() => undefined);
    return () => {
      cancelled = true;
    };
  }, [sticker.id, sticker.url]);

  const sizePercent = sizePercentUsed(sticker.size, STICKER_SPEC.maxBytes);
  const sourceName = label ?? conversion.sourcePlatform ?? "Upload";

  return (
    <Panel shadow="orange" style={styles.card}>
      <ModuleBar right={`STICKER · ${sticker.id.slice(0, 8).toUpperCase()}`}>MODULE 02 — EDITOR</ModuleBar>

      <PosterTitle size={36} lineHeight={35} style={{ marginTop: 16 }}>
        STICKER <Text style={{ color: colors.orange }}>READY.</Text>
      </PosterTitle>
      <Body size={14} style={{ marginTop: 10 }}>
        That&apos;s your animated WebP. Next: add it to your WhatsApp tray, share it to a chat, or save it.{" "}
      </Body>

      <View style={styles.previewWrap}>
        <CheckerFrame size={204} radius={20} shadow="inkSm">
          <StickerPreview uri={previewUri} size={156} radius={14} />
        </CheckerFrame>
      </View>

      <View style={{ marginTop: 18, gap: 14 }}>
        <SpecStats size={sticker.size} durationSeconds={sticker.durationSeconds} />

        <View>
          <View style={styles.meterLabels}>
            <Text style={styles.meterText}>Size vs. the 500 KB limit</Text>
            <Text style={styles.meterPercent}>{`${sizePercent}% USED`}</Text>
          </View>
          <View style={{ marginTop: 8 }}>
            <ProgressBar value={sizePercent} height={12} label="Sticker size relative to the 500 KB limit" />
          </View>
        </View>

        <View style={styles.metaCells}>
          <View style={styles.metaCell}>
            <Text style={styles.metaLabel}>OUTPUT</Text>
            <Text style={styles.metaValue} numberOfLines={1}>
              sticker.webp
            </Text>
          </View>
          <View style={[styles.metaCell, { flex: 1.1 }]}>
            <Text style={styles.metaLabel}>YOUR SOURCE</Text>
            <Text style={styles.metaValue} numberOfLines={2}>
              Auto-deletes in 24 h
            </Text>
          </View>
        </View>

        <Body size={13}>
          {`Source: `}
          <Text style={styles.inlineStrong}>{sourceName}</Text>
          {conversion.originalSize ? ` · ${formatBytes(conversion.originalSize)} uploaded` : ""}. Animated WebP, loops
          forever, no audio.
        </Body>
      </View>

      <View style={styles.actions}>
        <PillButton
          size="lg"
          fullWidth
          label="Continue to share"
          onPress={() => router.push({ pathname: "/sticker/[id]", params: { id: sticker.id } })}
          testID="continue-to-share"
        />
        <PillButton
          size="lg"
          fullWidth
          variant="secondary"
          icon={Plus}
          label="Make another"
          onPress={onNewSticker}
          style={{ marginTop: 10 }}
        />
      </View>

      <Text style={styles.finePrint}>
        Extracted links and uploads produce the same sticker file. The sticker stays online until you delete it — the
        delete key is kept on this phone only.
      </Text>
    </Panel>
  );
}

export function EditorScreen({ conversionId }: { conversionId: string }) {
  const goHome = useGoHome();
  const [job, setJob] = useState<JobResponse | null>(null);
  const [missing, setMissing] = useState(false);
  const [loadError, setLoadError] = useState<{ title: string; message: string } | null>(null);
  const [connectionNote, setConnectionNote] = useState(false);
  const [retryTick, setRetryTick] = useState(0);
  const [messageIndex, setMessageIndex] = useState(0);
  const [showLimits, setShowLimits] = useState(false);
  const [label] = useState<string | null>(() => recallJobLabel(conversionId));

  // Poll the job until it reaches a terminal status. Transient poll errors
  // (network blips, rate limiting) keep retrying instead of losing the view.
  useEffect(() => {
    let cancelled = false;
    let timer: ReturnType<typeof setTimeout> | undefined;
    let failures = 0;
    const controller = new AbortController();

    const schedule = (delayMs: number) => {
      if (cancelled) return;
      timer = setTimeout(() => void poll(), delayMs);
    };

    const poll = async () => {
      try {
        const next = await getJob(conversionId, { signal: controller.signal });
        if (cancelled) return;
        failures = 0;
        setConnectionNote(false);
        setLoadError(null);
        setMissing(false);
        setJob(next);
        const status = next.conversion.status;
        if (status === "completed" && next.sticker) {
          const owned = getOwned(next.sticker.id);
          if (owned) {
            rememberSticker({
              ...owned,
              size: next.sticker.size,
              durationSeconds: next.sticker.durationSeconds,
            });
          }
          return;
        }
        if (isActiveStatus(status)) schedule(POLL_INTERVAL_MS);
      } catch (error) {
        if (cancelled) return;
        if (error instanceof ApiClientError) {
          if (error.code === "NOT_FOUND") {
            setJob(null);
            setMissing(true);
            return;
          }
          if (error.code === "INVALID_REQUEST") {
            setLoadError({
              title: "That conversion link doesn't look right",
              message: "Check the address, or start a new sticker.",
            });
            return;
          }
        }
        failures += 1;
        if (failures >= 2) setConnectionNote(true);
        const rateLimitedDelay =
          error instanceof ApiClientError && error.retryAfterSeconds
            ? Math.min(error.retryAfterSeconds, 20) * 1000
            : null;
        schedule(rateLimitedDelay ?? (failures >= 3 ? 5000 : 2000));
      }
    };

    void poll();
    return () => {
      cancelled = true;
      controller.abort();
      if (timer) clearTimeout(timer);
    };
  }, [conversionId, retryTick]);

  const conversion = job?.conversion ?? null;
  const sticker = job?.sticker ?? null;
  const status = conversion?.status;
  const busy = !job || isActiveStatus(status);

  useEffect(() => {
    if (!busy) return;
    const interval = setInterval(() => {
      setMessageIndex((index) => (index + 1) % PROCESS_MESSAGES.length);
    }, 2400);
    return () => clearInterval(interval);
  }, [busy]);

  const backLink = <BackLink label="New sticker" onPress={goHome} />;

  // ---- Missing ---------------------------------------------------------------------
  if (missing) {
    return (
      <ScreenScroll>
        {backLink}
        <Panel shadow="orange" style={[styles.card, { marginTop: 8 }]}>
          <ModuleBar>MODULE 02 — EDITOR</ModuleBar>
          <View style={{ marginTop: 18 }}>
            <IconTile tone="butter">
              <AlertTriangle size={21} color={colors.ink} strokeWidth={2.2} />
            </IconTile>
          </View>
          <PosterTitle size={33} lineHeight={32} style={{ marginTop: 16 }}>
            WE COULDN&apos;T FIND <Text style={{ color: colors.orange }}>THAT CONVERSION.</Text>
          </PosterTitle>
          <Body size={14} style={{ marginTop: 10 }}>
            The link may be wrong, or the job was cleaned up after expiring. Start a new sticker and we&apos;ll keep you
            posted here.
          </Body>
          <View style={{ marginTop: 20 }}>
            <PillButton size="lg" fullWidth label="Make a new sticker" onPress={goHome} />
          </View>
        </Panel>
      </ScreenScroll>
    );
  }

  // ---- Bad id ----------------------------------------------------------------------
  if (loadError && !job) {
    return (
      <ScreenScroll>
        {backLink}
        <Panel shadow="orange" style={[styles.card, { marginTop: 8 }]}>
          <ModuleBar>MODULE 02 — EDITOR</ModuleBar>
          <View style={{ marginTop: 18 }}>
            <IconTile tone="butter">
              <AlertTriangle size={21} color={colors.ink} strokeWidth={2.2} />
            </IconTile>
          </View>
          <PosterTitle size={33} lineHeight={32} style={{ marginTop: 16 }}>
            THAT LINK <Text style={{ color: colors.orange }}>LOOKS OFF.</Text>
          </PosterTitle>
          <Body size={14} style={{ marginTop: 10 }}>
            {loadError.message}
          </Body>
          <View style={{ marginTop: 20, gap: 10 }}>
            <PillButton
              size="lg"
              fullWidth
              label="Try again"
              chipIcon={RefreshCw}
              onPress={() => {
                setLoadError(null);
                setRetryTick((tick) => tick + 1);
              }}
            />
            <PillButton size="lg" fullWidth variant="secondary" label="Back to home" onPress={goHome} />
          </View>
        </Panel>
      </ScreenScroll>
    );
  }

  // ---- Loading / in-progress ---------------------------------------------------------
  if (busy) {
    const hasSource = Boolean(conversion?.originalMediaUrl || conversion?.originalSize);
    const fromLink = Boolean(conversion?.sourceUrl);
    const steps: { title: string; state: "done" | "active" | "todo" }[] = [
      {
        title: fromLink ? "Fetch the animation" : "Receive the file",
        state: conversion && hasSource ? "done" : conversion ? "active" : "todo",
      },
      {
        title: "Convert to sticker",
        state: hasSource && (status === "queued" || status === "processing") ? "active" : "todo",
      },
      {
        title: "Ready to share",
        state: "todo",
      },
    ];

    return (
      <ScreenScroll>
        {backLink}
        <Panel shadow="orange" style={[styles.card, { marginTop: 8 }]}>
          <ModuleBar right={conversion ? `JOB · ${conversion.id.slice(0, 8).toUpperCase()}` : undefined}>
            MODULE 02 — EDITOR
          </ModuleBar>

          <PosterTitle size={35} lineHeight={34} style={{ marginTop: 16 }}>
            {!conversion ? (
              <>
                LOADING YOUR <Text style={{ color: colors.orange }}>CONVERSION.</Text>
              </>
            ) : fromLink && !hasSource ? (
              <>
                FETCHING YOUR <Text style={{ color: colors.orange }}>ANIMATION.</Text>
              </>
            ) : (
              <>
                COOKING YOUR <Text style={{ color: colors.orange }}>STICKER.</Text>
              </>
            )}
          </PosterTitle>
          <Body size={14} style={{ marginTop: 10 }}>
            {conversion
              ? "This screen updates by itself — keep the app open while the worker does its thing."
              : "This only takes a second."}
          </Body>

          <View style={{ marginTop: 20 }}>
            <View style={styles.progressLabels}>
              <Text style={styles.progressLabel}>CONVERSION IN PROGRESS</Text>
              <Text style={styles.progressLabel}>{`${STICKER_SPEC.width}×${STICKER_SPEC.height} · ≤ ${formatBytes(STICKER_SPEC.maxBytes)}`}</Text>
            </View>
            <View style={{ marginTop: 8 }}>
              <ProgressBar value={null} height={12} label="Conversion in progress" />
            </View>
            <View style={styles.processRow}>
              <ActivityIndicator size="small" color={colors.orange} />
              <Text style={styles.processText}>
                {conversion ? PROCESS_MESSAGES[messageIndex] : "Checking on your job…"}
              </Text>
            </View>
          </View>

          <View style={styles.steps} accessibilityLabel="Conversion steps">
            {steps.map((step, index) => (
              <StepRow key={step.title} index={index} title={step.title} state={step.state} />
            ))}
          </View>

          {conversion ? (
            <View style={styles.metaChips}>
              <MetaChip label="Source" value={label ?? (fromLink ? "Link" : "Your upload")} />
              {conversion.originalSize ? <MetaChip label="Size" value={formatBytes(conversion.originalSize)} /> : null}
              {conversion.duration ? <MetaChip label="Length" value={formatSeconds(conversion.duration)} /> : null}
            </View>
          ) : null}

          {connectionNote ? (
            <View style={styles.notePanel} accessibilityRole="alert">
              <AlertTriangle size={16} color={colors.orange} strokeWidth={2.2} style={{ marginTop: 1 }} />
              <Text style={styles.noteText}>
                Connection hiccup — still trying. Your conversion keeps running on the server.
              </Text>
            </View>
          ) : null}
        </Panel>
      </ScreenScroll>
    );
  }

  // ---- Failed / expired ---------------------------------------------------------------
  if (conversion && (status === "failed" || status === "expired")) {
    const info =
      status === "expired" ? friendlyJobError("EXPIRED") : friendlyJobError(conversion.errorCode, conversion.errorMessage);
    const code = conversion.errorCode ?? status;
    return (
      <ScreenScroll>
        {backLink}
        <Panel shadow="orange" style={[styles.card, { marginTop: 8 }]}>
          <ModuleBar right={`JOB · ${conversion.id.slice(0, 8).toUpperCase()}`}>MODULE 02 — EDITOR</ModuleBar>

          <View style={styles.failTop}>
            <IconTile tone="peach">
              <AlertTriangle size={21} color={colors.ink} strokeWidth={2.2} />
            </IconTile>
            <View style={styles.codeBadge}>
              <Text style={styles.codeBadgeText}>{code.toUpperCase()}</Text>
            </View>
          </View>

          <PosterTitle size={33} lineHeight={32} style={{ marginTop: 16 }}>
            THAT CLIP DIDN&apos;T <Text style={{ color: colors.orange }}>MAKE IT.</Text>
          </PosterTitle>
          <Text style={styles.failTitle}>{info.title}</Text>
          <Body size={14} style={{ marginTop: 4 }}>
            {info.message}
          </Body>

          {conversion.sourceUrl ? (
            <View style={styles.tipPanel}>
              <Text style={styles.tipText}>
                <Text style={styles.tipStrong}>Link tip: </Text>
                posts that are private, region-locked or from unsupported sites can&apos;t be fetched, and the
                third-party downloader can change without notice. Downloading the clip and uploading the file avoids
                all of that.
              </Text>
            </View>
          ) : null}

          <View style={{ marginTop: 20, gap: 10 }}>
            <PillButton size="lg" fullWidth label="Try another clip" onPress={goHome} />
            <PillButton
              size="lg"
              fullWidth
              variant="secondary"
              label={showLimits ? "Hide what fits" : "See what fits"}
              onPress={() => setShowLimits((value) => !value)}
            />
          </View>

          {showLimits ? <LimitsList /> : null}

          <Text style={styles.idLine}>{`CONVERSION ${conversion.id} · ${code}`}</Text>
        </Panel>
      </ScreenScroll>
    );
  }

  // ---- Completed -----------------------------------------------------------------------
  if (conversion && status === "completed" && sticker) {
    return (
      <ScreenScroll>
        {backLink}
        <View style={{ marginTop: 8 }}>
          <CompletedView conversion={conversion} sticker={sticker} label={label} onNewSticker={goHome} />
        </View>
      </ScreenScroll>
    );
  }

  // ---- Unexpected answer ---------------------------------------------------------------
  return (
    <ScreenScroll>
      {backLink}
      <Panel shadow="orange" style={[styles.card, { marginTop: 8 }]}>
        <ModuleBar>MODULE 02 — EDITOR</ModuleBar>
        <PosterTitle size={33} lineHeight={32} style={{ marginTop: 16 }}>
          SOMETHING <Text style={{ color: colors.orange }}>LOOKED OFF.</Text>
        </PosterTitle>
        <Body size={14} style={{ marginTop: 10 }}>
          We got an answer we didn&apos;t recognise. Refresh this screen or start again.
        </Body>
        <View style={{ marginTop: 20, gap: 10 }}>
          <PillButton
            size="lg"
            fullWidth
            label="Refresh"
            chipIcon={RefreshCw}
            onPress={() => {
              setJob(null);
              setConnectionNote(false);
              setRetryTick((tick) => tick + 1);
            }}
          />
          <PillButton size="lg" fullWidth variant="secondary" label="Back to home" onPress={goHome} />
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
    width: 48,
    height: 48,
    borderRadius: 14,
    borderWidth: BORDER,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
    ...shadows.inkXs,
  },
  previewWrap: {
    marginTop: 20,
    alignItems: "center",
  },
  meterLabels: {
    flexDirection: "row",
    alignItems: "baseline",
    justifyContent: "space-between",
    gap: 10,
  },
  meterText: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    color: colors.inkSoft,
    flexShrink: 1,
  },
  meterPercent: {
    ...labelMono,
    fontSize: 10,
    color: colors.ink,
  },
  metaCells: {
    flexDirection: "row",
    gap: 8,
  },
  metaCell: {
    flex: 1,
    borderRadius: 13,
    borderWidth: 1,
    borderColor: colors.ink16,
    backgroundColor: colors.cream,
    paddingHorizontal: 11,
    paddingVertical: 9,
    justifyContent: "center",
  },
  metaLabel: {
    ...labelMono,
    fontSize: 8.5,
    lineHeight: 12,
    color: colors.inkMute,
  },
  metaValue: {
    fontFamily: fonts.mono,
    fontWeight: "700",
    fontSize: 11,
    lineHeight: 15,
    color: colors.ink,
    marginTop: 3,
  },
  inlineStrong: {
    fontFamily: fonts.bold,
    color: colors.ink,
  },
  actions: {
    marginTop: 22,
  },
  finePrint: {
    marginTop: 16,
    paddingTop: 14,
    borderTopWidth: 1,
    borderTopColor: colors.ink12,
    fontFamily: fonts.regular,
    fontSize: 12,
    lineHeight: 18,
    color: colors.inkSoft,
  },
  progressLabels: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  progressLabel: {
    ...labelMono,
    fontSize: 9.5,
    lineHeight: 13,
    color: colors.inkSoft,
    flexShrink: 1,
  },
  processRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    marginTop: 12,
  },
  processText: {
    fontFamily: fonts.bold,
    fontSize: 13.5,
    color: colors.ink,
    flexShrink: 1,
  },
  steps: {
    gap: 8,
    marginTop: 18,
  },
  stepRow: {
    flexDirection: "row",
    alignItems: "center",
    gap: 10,
    borderRadius: 13,
    borderWidth: BORDER,
    borderColor: colors.ink,
    paddingHorizontal: 11,
    paddingVertical: 9,
  },
  stepRowDone: {
    backgroundColor: colors.sageTint,
  },
  stepRowActive: {
    backgroundColor: colors.ink,
  },
  stepRowTodo: {
    backgroundColor: colors.paper,
  },
  stepChip: {
    width: 24,
    height: 24,
    borderRadius: 8,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  stepChipText: {
    fontFamily: fonts.mono,
    fontWeight: "700",
    fontSize: 9.5,
    color: colors.inkSoft,
  },
  stepRowText: {
    fontFamily: fonts.bold,
    fontSize: 12.5,
    letterSpacing: 0.2,
    color: colors.ink,
    flexShrink: 1,
  },
  metaChips: {
    flexDirection: "row",
    flexWrap: "wrap",
    gap: 8,
    marginTop: 16,
  },
  metaChip: {
    flexDirection: "row",
    alignItems: "center",
    gap: 6,
    maxWidth: "100%",
    borderRadius: radii.pill,
    borderWidth: 1,
    borderColor: colors.ink16,
    backgroundColor: colors.cream,
    paddingHorizontal: 10,
    paddingVertical: 6,
  },
  metaChipLabel: {
    ...labelMono,
    fontSize: 8.5,
    color: colors.inkMute,
  },
  metaChipValue: {
    ...labelMono,
    fontSize: 9.5,
    color: colors.ink,
    flexShrink: 1,
  },
  notePanel: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 9,
    marginTop: 16,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.ink16,
    borderLeftWidth: 3,
    borderLeftColor: colors.orange,
    backgroundColor: colors.butterTint,
    paddingHorizontal: 13,
    paddingVertical: 11,
  },
  noteText: {
    flex: 1,
    fontFamily: fonts.semibold,
    fontSize: 13,
    lineHeight: 19,
    color: colors.ink,
  },
  failTop: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 12,
    marginTop: 18,
  },
  codeBadge: {
    borderRadius: radii.pill,
    borderWidth: BORDER,
    borderColor: colors.ink,
    backgroundColor: colors.orange,
    paddingHorizontal: 10,
    paddingVertical: 5,
    flexShrink: 1,
  },
  codeBadgeText: {
    ...labelMono,
    fontSize: 9.5,
    color: colors.ink,
  },
  failTitle: {
    marginTop: 12,
    fontFamily: fonts.bold,
    fontSize: 15,
    lineHeight: 21,
    color: colors.ink,
  },
  tipPanel: {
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
  tipText: {
    fontFamily: fonts.regular,
    fontSize: 13,
    lineHeight: 19.5,
    color: colors.inkSoft,
  },
  tipStrong: {
    fontFamily: fonts.bold,
    color: colors.ink,
  },
  limitsBox: {
    marginTop: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.ink16,
    backgroundColor: colors.cream,
    padding: 13,
  },
  limitsText: {
    fontFamily: fonts.regular,
    fontSize: 12.5,
    lineHeight: 18.5,
    color: colors.inkSoft,
  },
  limitsStrong: {
    fontFamily: fonts.bold,
    color: colors.ink,
  },
  idLine: {
    ...labelMono,
    fontSize: 9,
    lineHeight: 14,
    color: colors.inkMute,
    marginTop: 16,
  },
});
