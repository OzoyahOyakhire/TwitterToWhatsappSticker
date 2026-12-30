import { useEffect, useRef, useState } from "react";
import { useRouter } from "expo-router";
import * as DocumentPicker from "expo-document-picker";
import * as ImagePicker from "expo-image-picker";
import { AlertTriangle, Link2, Upload, X } from "lucide-react-native";
import { ActivityIndicator, Pressable, StyleSheet, Text, TextInput, View } from "react-native";
import { ApiClientError, getCapabilities, requestExtraction } from "@/lib/api";
import {
  CLIP_DOCUMENT_TYPES,
  MAX_UPLOAD_MB,
  TRIM_OPTIONS,
  fallbackNameFromUri,
  guessMimeType,
  kindFromMime,
  labelForLink,
  validateClip,
  type Clip,
} from "@/lib/clip";
import { friendlyJobError } from "@/lib/errors";
import { formatBytes, formatCountdown } from "@/lib/format";
import { rememberJobLabel, rememberSticker } from "@/lib/history";
import { takeIncomingShareItem, subscribeIncomingShare } from "@/lib/incoming-share";
import { BORDER, colors, fonts, labelMono, radii, shadows } from "@/lib/theme";
import { uploadAnimation } from "@/lib/upload";
import { PillButton } from "@/components/ui/pill-button";
import { ProgressBar } from "@/components/ui/progress-bar";
import { SegmentedControl } from "@/components/ui/segmented-control";

const IMAGE_PICKER_OPTIONS: ImagePicker.ImagePickerOptions = {
  mediaTypes: ["videos", "images"],
  allowsMultipleSelection: false,
  allowsEditing: false,
  // quality 1 keeps animated GIFs animated on Android (per expo-image-picker docs).
  quality: 1,
};

type Mode = "upload" | "link";
type Phase = "idle" | "uploading" | "starting";

interface ComposerError {
  title: string;
  message: string;
  code?: string;
}

function toComposerError(error: unknown): ComposerError {
  if (error instanceof ApiClientError) {
    const friendly = friendlyJobError(error.code, error.message);
    const message =
      error.code === "RATE_LIMITED" && error.retryAfterSeconds
        ? `Too many requests. Try again in about ${formatCountdown(error.retryAfterSeconds)}.`
        : error.message || friendly.message;
    return { title: friendly.title, message, code: error.code };
  }
  return { title: "Something went wrong", message: "Please try again in a moment." };
}

const MODE_OPTIONS = [
  { value: "upload" as const, label: "Upload file", icon: Upload },
  { value: "link" as const, label: "Paste link", icon: Link2 },
];

export function Composer() {
  const router = useRouter();
  const [mode, setMode] = useState<Mode>("upload");
  const [clip, setClip] = useState<Clip | null>(null);
  const [trimSeconds, setTrimSeconds] = useState<number>(10);
  const [linkValue, setLinkValue] = useState("");
  const [phase, setPhase] = useState<Phase>("idle");
  const [progress, setProgress] = useState(0);
  const [error, setError] = useState<ComposerError | null>(null);
  const [extractionEnabled, setExtractionEnabled] = useState<boolean | null>(null);
  const abortRef = useRef<AbortController | null>(null);

  useEffect(() => {
    const controller = new AbortController();
    getCapabilities({ signal: controller.signal })
      .then((capabilities) => setExtractionEnabled(capabilities.extractionEnabled))
      .catch(() => {
        if (!controller.signal.aborted) setExtractionEnabled(false);
      });
    return () => controller.abort();
  }, []);

  useEffect(() => () => abortRef.current?.abort(), []);

  // Clips or links shared into the app from another app (gallery, X, Files…).
  useEffect(() => {
    const applyIncoming = () => {
      const item = takeIncomingShareItem();
      if (!item) return;
      if (item.kind === "clip" && item.clip) {
        setMode("upload");
        setClip(item.clip);
        setError(null);
      } else if (item.kind === "link" && item.url) {
        setMode("link");
        setLinkValue(item.url);
        setError(null);
      }
    };
    applyIncoming();
    return subscribeIncomingShare(applyIncoming);
  }, []);

  const busy = phase !== "idle";

  function switchMode(next: Mode) {
    if (busy) return;
    setMode(next);
    setError(null);
  }

  function acceptClip(candidate: Clip) {
    if (busy) return;
    setError(null);
    const problem = validateClip(candidate);
    if (problem) {
      setError(problem);
      return;
    }
    setClip(candidate);
    setMode("upload");
  }

  async function pickFromLibrary() {
    if (busy) return;
    try {
      const result = await ImagePicker.launchImageLibraryAsync(IMAGE_PICKER_OPTIONS);
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      if (!asset) return;
      const name = asset.fileName ?? fallbackNameFromUri(asset.uri, asset.type === "video" ? "clip.mp4" : "clip");
      const mimeType = asset.mimeType ?? guessMimeType(name);
      acceptClip({
        uri: asset.uri,
        name,
        size: asset.fileSize ?? null,
        mimeType,
        kind: kindFromMime(mimeType, name),
      });
    } catch {
      setError({ title: "Couldn't open your library", message: "Please try again." });
    }
  }

  async function pickFromFiles() {
    if (busy) return;
    try {
      const result = await DocumentPicker.getDocumentAsync({
        type: CLIP_DOCUMENT_TYPES,
        copyToCacheDirectory: true,
        multiple: false,
      });
      if (result.canceled || !result.assets?.length) return;
      const asset = result.assets[0];
      if (!asset) return;
      const name = asset.name || fallbackNameFromUri(asset.uri);
      const mimeType = asset.mimeType ?? guessMimeType(name);
      acceptClip({
        uri: asset.uri,
        name,
        size: asset.size ?? null,
        mimeType,
        kind: kindFromMime(mimeType, name),
      });
    } catch {
      setError({ title: "Couldn't open your files", message: "Please try again." });
    }
  }

  async function handleUpload() {
    if (!clip || busy) return;
    setError(null);
    setPhase("uploading");
    setProgress(0);
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const response = await uploadAnimation(clip, {
        trimToSeconds: trimSeconds,
        signal: controller.signal,
        onProgress: (fraction) => setProgress(fraction),
      });
      rememberSticker({
        id: response.conversion.id,
        deleteToken: response.deleteToken,
        createdAt: new Date().toISOString(),
        label: clip.name.slice(0, 120),
      });
      rememberJobLabel(response.conversion.id, clip.name);
      abortRef.current = null;
      setPhase("idle");
      setProgress(0);
      router.push({ pathname: "/editor/[id]", params: { id: response.conversion.id } });
    } catch (caught) {
      abortRef.current = null;
      setPhase("idle");
      if (caught instanceof ApiClientError && caught.message === "The upload was cancelled.") return;
      setError(toComposerError(caught));
    }
  }

  async function handleLinkSubmit() {
    if (busy) return;
    const trimmed = linkValue.trim();
    if (trimmed.length < 8) {
      setError({ title: "Paste the full link", message: "The link looks too short. Copy the whole post or media URL." });
      return;
    }
    setError(null);
    setPhase("starting");
    const controller = new AbortController();
    abortRef.current = controller;
    try {
      const response = await requestExtraction(trimmed, { signal: controller.signal });
      const label = labelForLink(trimmed);
      rememberSticker({
        id: response.conversion.id,
        deleteToken: response.deleteToken,
        createdAt: new Date().toISOString(),
        label,
      });
      rememberJobLabel(response.conversion.id, label);
      abortRef.current = null;
      setPhase("idle");
      router.push({ pathname: "/editor/[id]", params: { id: response.conversion.id } });
    } catch (caught) {
      abortRef.current = null;
      setPhase("idle");
      if (caught instanceof ApiClientError && caught.code === "EXTRACTION_DISABLED") setExtractionEnabled(false);
      setError(toComposerError(caught));
    }
  }

  function cancelUpload() {
    abortRef.current?.abort();
  }

  const linkHint =
    extractionEnabled === false
      ? "Link extraction is switched off on this server. Pick a clip from your gallery instead — it works exactly the same."
      : extractionEnabled === null
        ? "Checking whether link extraction is available…"
        : "Public links only. X/Twitter links go through a third-party downloader and can fail if the post is private or the service changes.";

  return (
    <View style={styles.tray}>
      <View style={styles.card}>
        <View style={styles.moduleBar}>
          <View style={styles.moduleLeft}>
            <View style={styles.orangeSquare} />
            <Text style={styles.moduleTitle} numberOfLines={1}>
              MODULE 01 — INPUT
            </Text>
          </View>
          <Text style={styles.moduleRight} numberOfLines={1}>
            FREE · NO ACCOUNT
          </Text>
        </View>

        <SegmentedControl value={mode} options={MODE_OPTIONS} onChange={switchMode} disabled={busy} />

        {mode === "upload" ? (
          <View style={styles.pane}>
            <Pressable
              accessibilityRole="button"
              accessibilityLabel={clip ? `Selected clip: ${clip.name}. Tap to choose another.` : "Choose a clip"}
              disabled={busy}
              onPress={pickFromLibrary}
              style={({ pressed }) => [styles.dropzone, pressed && styles.dropzonePressed, busy && styles.dimmed]}
            >
              <View style={styles.dropOrb}>
                <Upload size={18} color={colors.ink} strokeWidth={2.2} />
              </View>
              <View style={styles.dropText}>
                {clip ? (
                  <>
                    <Text style={styles.clipName} numberOfLines={1}>
                      {clip.name}
                    </Text>
                    <Text style={styles.clipMeta} numberOfLines={1}>
                      {formatBytes(clip.size)} / READY TO CUT
                    </Text>
                  </>
                ) : (
                  <>
                    <Text style={styles.dropTitle}>Choose a clip</Text>
                    <Text style={styles.clipMeta} numberOfLines={2}>
                      {`MP4 · WEBM · GIF · APNG / ${MAX_UPLOAD_MB} MB MAX`}
                    </Text>
                  </>
                )}
              </View>
              {clip ? <Text style={styles.changeLabel}>CHANGE</Text> : null}
            </Pressable>

            <Pressable
              accessibilityRole="button"
              disabled={busy}
              onPress={pickFromFiles}
              hitSlop={8}
              style={({ pressed }) => [styles.browseRow, pressed && { opacity: 0.6 }]}
            >
              <Text style={styles.browseText}>GIF or WebM missing? Browse files</Text>
            </Pressable>

            <View style={styles.trimRow}>
              <Text style={styles.trimLabel}>MAX LENGTH</Text>
              <View style={styles.trimPills}>
                {TRIM_OPTIONS.map((option) => {
                  const selected = trimSeconds === option.seconds;
                  return (
                    <Pressable
                      key={option.seconds}
                      accessibilityRole="button"
                      accessibilityState={{ selected, disabled: busy }}
                      disabled={busy}
                      onPress={() => setTrimSeconds(option.seconds)}
                      style={({ pressed }) => [
                        styles.trimPill,
                        selected ? styles.trimPillSelected : styles.trimPillIdle,
                        busy && styles.dimmed,
                        pressed && { opacity: 0.85 },
                      ]}
                    >
                      <Text style={[styles.trimPillText, selected && styles.trimPillTextSelected]}>{option.label}</Text>
                    </Pressable>
                  );
                })}
              </View>
            </View>

            <PillButton
              size="lg"
              fullWidth
              label={phase === "uploading" ? `Uploading… ${Math.round(progress * 100)}%` : "Make my sticker"}
              chipSpinner={phase === "uploading"}
              disabled={!clip || busy}
              onPress={() => void handleUpload()}
              testID="make-sticker-button"
            />

            {phase === "uploading" ? (
              <View style={styles.uploadStatus}>
                <ProgressBar value={progress > 0 ? progress * 100 : null} label="Upload progress" />
                <View style={styles.uploadRow}>
                  <Text style={styles.uploadHint}>Sending your clip to the converter…</Text>
                  <Pressable
                    accessibilityRole="button"
                    accessibilityLabel="Cancel upload"
                    onPress={cancelUpload}
                    hitSlop={10}
                    style={styles.cancelButton}
                  >
                    <X size={13} color={colors.ink} strokeWidth={2.6} />
                    <Text style={styles.cancelText}>CANCEL</Text>
                  </Pressable>
                </View>
              </View>
            ) : null}
          </View>
        ) : (
          <View style={styles.pane}>
            <Text style={styles.inputLabel}>LINK TO A POST OR ANIMATION</Text>
            <TextInput
              value={linkValue}
              onChangeText={setLinkValue}
              editable={!busy && extractionEnabled !== false}
              placeholder="https://x.com/…/status/…"
              placeholderTextColor={colors.inkMute}
              autoCapitalize="none"
              autoCorrect={false}
              keyboardType="url"
              autoComplete="url"
              textContentType="URL"
              returnKeyType="go"
              onSubmitEditing={() => void handleLinkSubmit()}
              accessibilityLabel="Link to a post or animation"
              style={[styles.input, (busy || extractionEnabled === false) && styles.dimmed]}
            />
            <Text style={styles.linkHint}>{linkHint}</Text>
            <PillButton
              size="lg"
              fullWidth
              label={phase === "starting" ? "Starting…" : "Fetch & convert"}
              chipSpinner={phase === "starting"}
              disabled={busy || extractionEnabled !== true}
              onPress={() => void handleLinkSubmit()}
              testID="fetch-link-button"
            />
            {phase === "starting" ? (
              <View style={styles.inlineSpinner}>
                <ActivityIndicator size="small" color={colors.orange} />
                <Text style={styles.uploadHint}>Checking that link and queuing the job…</Text>
              </View>
            ) : null}
          </View>
        )}

        {error ? (
          <View accessibilityRole="alert" style={styles.errorPanel}>
            <AlertTriangle size={16} color={colors.orange} strokeWidth={2.2} style={{ marginTop: 2 }} />
            <View style={{ flex: 1, gap: 3 }}>
              <Text style={styles.errorTitle}>{error.title}</Text>
              <Text style={styles.errorMessage}>{error.message}</Text>
              {error.code ? <Text style={styles.errorCode}>{error.code}</Text> : null}
            </View>
          </View>
        ) : null}

        <Text style={styles.finePrint}>{"512 × 512 · ≤ 500 KB\nSources auto-delete in 24 h"}</Text>
      </View>
    </View>
  );
}

const styles = StyleSheet.create({
  tray: {
    borderRadius: radii.xxl,
    padding: 6,
    backgroundColor: colors.white60,
    borderWidth: 1,
    borderColor: colors.white85,
    ...shadows.soft,
  },
  card: {
    borderRadius: 22,
    borderWidth: BORDER,
    borderColor: colors.ink,
    backgroundColor: colors.paper,
    padding: 16,
    ...shadows.orange,
    borderCurve: "continuous",
  },
  moduleBar: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
    marginBottom: 12,
  },
  moduleLeft: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
    flexShrink: 1,
    minWidth: 0,
  },
  orangeSquare: {
    width: 8,
    height: 8,
    backgroundColor: colors.orange,
    flexShrink: 0,
  },
  moduleTitle: {
    ...labelMono,
    fontSize: 10,
    lineHeight: 14,
    color: colors.ink,
    flexShrink: 1,
  },
  moduleRight: {
    ...labelMono,
    fontSize: 8.5,
    lineHeight: 13,
    color: colors.inkMute,
    flexShrink: 0,
  },
  pane: {
    marginTop: 14,
    gap: 12,
  },
  dropzone: {
    flexDirection: "row",
    alignItems: "center",
    gap: 12,
    borderRadius: 16,
    borderWidth: BORDER,
    borderStyle: "dashed",
    borderColor: colors.ink,
    backgroundColor: colors.sageTint,
    paddingHorizontal: 14,
    paddingVertical: 14,
  },
  dropzonePressed: {
    backgroundColor: colors.butterTint,
  },
  dropOrb: {
    width: 44,
    height: 44,
    borderRadius: 22,
    borderWidth: BORDER,
    borderColor: colors.ink,
    backgroundColor: colors.paper,
    alignItems: "center",
    justifyContent: "center",
    flexShrink: 0,
  },
  dropText: {
    flex: 1,
    minWidth: 0,
    gap: 3,
  },
  dropTitle: {
    fontFamily: fonts.bold,
    fontSize: 15,
    lineHeight: 20,
    color: colors.ink,
  },
  clipName: {
    fontFamily: fonts.bold,
    fontSize: 15,
    lineHeight: 20,
    color: colors.ink,
  },
  clipMeta: {
    ...labelMono,
    fontSize: 9.5,
    lineHeight: 14,
    color: colors.inkSoft,
  },
  changeLabel: {
    ...labelMono,
    fontSize: 9.5,
    color: colors.inkSoft,
    textDecorationLine: "underline",
    flexShrink: 0,
  },
  browseRow: {
    alignSelf: "flex-end",
    paddingVertical: 4,
    marginTop: -6,
  },
  browseText: {
    ...labelMono,
    fontSize: 9.5,
    color: colors.inkSoft,
    textDecorationLine: "underline",
  },
  trimRow: {
    gap: 6,
  },
  trimPills: {
    flexDirection: "row",
    alignItems: "center",
    flexWrap: "wrap",
    gap: 8,
  },
  trimLabel: {
    ...labelMono,
    fontSize: 9.5,
    color: colors.inkMute,
  },
  trimPill: {
    height: 44,
    minWidth: 48,
    paddingHorizontal: 14,
    borderRadius: radii.pill,
    borderWidth: BORDER,
    borderColor: colors.ink,
    alignItems: "center",
    justifyContent: "center",
  },
  trimPillIdle: {
    backgroundColor: colors.paper,
  },
  trimPillSelected: {
    backgroundColor: colors.ink,
  },
  trimPillText: {
    fontFamily: fonts.bold,
    fontSize: 14,
    color: colors.ink,
  },
  trimPillTextSelected: {
    color: colors.paper,
  },
  uploadStatus: {
    gap: 8,
  },
  uploadRow: {
    flexDirection: "row",
    alignItems: "center",
    justifyContent: "space-between",
    gap: 8,
  },
  uploadHint: {
    fontFamily: fonts.semibold,
    fontSize: 12,
    lineHeight: 17,
    color: colors.inkSoft,
    flexShrink: 1,
  },
  cancelButton: {
    flexDirection: "row",
    alignItems: "center",
    gap: 4,
    minHeight: 44,
    paddingHorizontal: 6,
  },
  cancelText: {
    ...labelMono,
    fontSize: 9.5,
    color: colors.ink,
  },
  inputLabel: {
    ...labelMono,
    fontSize: 9.5,
    color: colors.inkSoft,
  },
  input: {
    height: 50,
    borderRadius: 12,
    borderWidth: BORDER,
    borderColor: colors.ink,
    backgroundColor: colors.paper,
    paddingHorizontal: 14,
    fontFamily: fonts.medium,
    fontSize: 16,
    color: colors.ink,
  },
  linkHint: {
    fontFamily: fonts.regular,
    fontSize: 12.5,
    lineHeight: 19,
    color: colors.inkSoft,
    marginTop: -4,
  },
  inlineSpinner: {
    flexDirection: "row",
    alignItems: "center",
    gap: 8,
  },
  errorPanel: {
    flexDirection: "row",
    alignItems: "flex-start",
    gap: 10,
    marginTop: 14,
    borderRadius: 14,
    borderWidth: 1,
    borderColor: colors.ink16,
    borderLeftWidth: 3,
    borderLeftColor: colors.orange,
    backgroundColor: colors.peachTint,
    paddingHorizontal: 14,
    paddingVertical: 12,
  },
  errorTitle: {
    fontFamily: fonts.bold,
    fontSize: 14,
    lineHeight: 19,
    color: colors.ink,
  },
  errorMessage: {
    fontFamily: fonts.regular,
    fontSize: 13.5,
    lineHeight: 19,
    color: colors.inkSoft,
  },
  errorCode: {
    ...labelMono,
    fontSize: 9,
    color: colors.inkMute,
  },
  finePrint: {
    ...labelMono,
    fontSize: 9,
    lineHeight: 15,
    color: colors.inkMute,
    textAlign: "center",
    marginTop: 14,
  },
  dimmed: {
    opacity: 0.55,
  },
});
