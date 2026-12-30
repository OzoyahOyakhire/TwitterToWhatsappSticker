import { useMemo, useSyncExternalStore } from "react";
import { getOwnedSnapshot, parseOwned, subscribeOwned, type OwnedSticker } from "./history";

/** Stickers remembered on this device, newest first. Re-renders when history changes. */
export function useOwnedStickers(): OwnedSticker[] {
  const raw = useSyncExternalStore(subscribeOwned, getOwnedSnapshot, () => "");
  return useMemo(() => parseOwned(raw), [raw]);
}
