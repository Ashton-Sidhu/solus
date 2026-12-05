import { useEffect, useState } from "react";
import { InteractionManager } from "react-native";

const hasInteractionManager = () => Boolean(InteractionManager?.runAfterInteractions);

export function useDeferredMount(enabled = true, resetKey?: string): boolean {
  const [readyKey, setReadyKey] = useState<string | null>(() =>
    enabled && !hasInteractionManager() ? (resetKey ?? "") : null,
  );
  const currentKey = resetKey ?? "";
  useEffect(() => {
    if (!enabled) return;
    if (!hasInteractionManager()) {
      setReadyKey(currentKey);
      return;
    }
    let cancelled = false;
    const task = InteractionManager.runAfterInteractions(() => {
      if (!cancelled) setReadyKey(currentKey);
    });
    return () => {
      cancelled = true;
      task?.cancel?.();
    };
  }, [enabled, currentKey]);
  return enabled && readyKey === currentKey;
}
