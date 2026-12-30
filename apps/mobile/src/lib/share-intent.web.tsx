import type { ReactNode } from "react";
import type { IncomingShareState, SharedFile, SharedPayload } from "./share-intent";

export type { SharedFile, SharedPayload, IncomingShareState };

/** Web preview build: share intents are a native-only feature. */
export function IncomingShareProvider({ children }: { children: ReactNode }) {
  return <>{children}</>;
}

export function useIncomingShare(): IncomingShareState {
  return { hasShare: false, payload: null, reset: () => undefined };
}
