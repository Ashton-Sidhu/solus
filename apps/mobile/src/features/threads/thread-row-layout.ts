import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { sessionRowLayoutPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { resolveSidebarRowLayout } from "@solus-mobile/lib/client/threadRowLayout";
import { useMemo } from "react";

import { solus } from "../../runtime";

const EMPTY_LAYOUT = {};

export function useThreadRowLayout() {
  const stored = useDevicePreference(solus.devicePreferences, sessionRowLayoutPreference) ?? EMPTY_LAYOUT;
  return useMemo(() => resolveSidebarRowLayout(stored), [stored]);
}
