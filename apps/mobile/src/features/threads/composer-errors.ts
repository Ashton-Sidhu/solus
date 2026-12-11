import { useCallback, useSyncExternalStore } from "react";
import { KeyedListeners } from "@solus-mobile/lib/listeners";

const errors = new Map<string, string>();
const errorChanges = new KeyedListeners();

export function setThreadComposerError(threadKey: string, message: string): void {
  if (errors.get(threadKey) === message) return;
  errors.set(threadKey, message);
  errorChanges.notify(threadKey);
}

export function clearThreadComposerError(threadKey: string): void {
  if (errors.delete(threadKey)) errorChanges.notify(threadKey);
}


export function useThreadComposerError(threadKey: string): string | null {
  const subscribe = useCallback(
    (listener: () => void) => errorChanges.subscribe(threadKey, listener),
    [threadKey],
  );
  const read = () => errors.get(threadKey) ?? null;
  return useSyncExternalStore(subscribe, read, read);
}
