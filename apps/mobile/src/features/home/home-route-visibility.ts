import { useNavigation } from "@react-navigation/native";
import { useContext, useSyncExternalStore } from "react";

import {
  NativePrimaryColumnContext,
  NativeWorkspaceTabActivityContext,
} from "../../native/v5-workspace-context";

let homeVisible: boolean | null = null;
const visibilityListeners = new Set<() => void>();

function setHomeVisible(next: boolean) {
  if (next === homeVisible) return;
  homeVisible = next;
  for (const listener of visibilityListeners) listener();
}

function subscribeHomeVisibility(onChange: () => void) {
  visibilityListeners.add(onChange);
  return () => {
    visibilityListeners.delete(onChange);
    if (visibilityListeners.size === 0) homeVisible = null;
  };
}

let onHomeCovered: (() => void) | null = null;

export function runWhenHomeCovered(action: () => void): void {
  onHomeCovered = action;
}

export function recordHomeTransitionStart(closing: boolean): void {
  if (closing) return;
  onHomeCovered = null;
  setHomeVisible(true);
}

export function recordHomeTransitionEnd(closing: boolean, homeFocused: boolean): void {
  if (!closing || homeFocused) return;
  setHomeVisible(false);
  const action = onHomeCovered;
  onHomeCovered = null;
  action?.();
}

export function recordHomeFocus(): void {
  setHomeVisible(true);
}

export function useHomeRouteVisible(): boolean {
  const navigation = useNavigation();
  const primaryColumn = useContext(NativePrimaryColumnContext);
  const tabActive = useContext(NativeWorkspaceTabActivityContext)?.active ?? true;
  const visible = useSyncExternalStore(subscribeHomeVisibility, () => homeVisible);
  if (primaryColumn) return primaryColumn.presented;
  if (!tabActive) return false;
  return visible ?? navigation.isFocused();
}
