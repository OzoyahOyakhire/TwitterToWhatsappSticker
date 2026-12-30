import type { ReactNode } from "react";
import { ShareIntentProvider as BaseProvider, useShareIntentContext } from "expo-share-intent";

/** Normalised view of a clip/link shared into the app from another app. */
export interface SharedFile {
  path: string;
  fileName?: string | null;
  fileSize?: number | null;
  mimeType?: string | null;
}

export interface SharedPayload {
  files: SharedFile[];
  webUrl: string | null;
  text: string | null;
}

export interface IncomingShareState {
  hasShare: boolean;
  payload: SharedPayload | null;
  reset: () => void;
}

export function IncomingShareProvider({ children }: { children: ReactNode }) {
  return (
    <BaseProvider options={{ debug: false, resetOnBackground: false }}>
      {children}
    </BaseProvider>
  );
}

export function useIncomingShare(): IncomingShareState {
  const { hasShareIntent, shareIntent, resetShareIntent } = useShareIntentContext();
  if (!hasShareIntent) {
    return { hasShare: false, payload: null, reset: () => resetShareIntent() };
  }
  const files: SharedFile[] = (shareIntent.files ?? []).map((file) => ({
    path: file.path,
    fileName: file.fileName,
    fileSize: file.size,
    mimeType: file.mimeType,
  }));
  return {
    hasShare: true,
    payload: { files, webUrl: shareIntent.webUrl ?? null, text: shareIntent.text ?? null },
    reset: () => resetShareIntent(),
  };
}
