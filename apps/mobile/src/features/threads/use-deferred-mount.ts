import { useEffect, useState } from "react";

export function useDeferredMount(enabled = true, resetKey?: string): boolean {
  const currentKey = resetKey ?? "";
  const [readyKey, setReadyKey] = useState<string | null>(() => (enabled ? currentKey : null));
  useEffect(() => {
    if (enabled) setReadyKey(currentKey);
  }, [enabled, currentKey]);
  return enabled && readyKey === currentKey;
}
