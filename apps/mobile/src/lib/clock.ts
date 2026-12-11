import { deadlineStore, minuteTick } from "@solus-mobile/lib/clock";
import { useSyncExternalStore } from "react";

export function useDeadlinePassed(deadlineMs: number | null): boolean {
  const store = deadlineStore(deadlineMs);
  return useSyncExternalStore(store.subscribe, store.getSnapshot, store.getSnapshot);
}


export function minuteTickToEpochMs(minute: string): number {
  return Date.parse(`${minute}:00Z`);
}

export function useNowMinuteMs(): number {
  return minuteTickToEpochMs(
    useSyncExternalStore(minuteTick.subscribe, minuteTick.getSnapshot, minuteTick.getSnapshot),
  );
}
