import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { sessionRowLayoutPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import {
  MOBILE_DEFAULT_STORED_LAYOUT,
  resolveSidebarRowLayout,
  withoutSidebarRowItem,
} from "@solus-mobile/lib/client/threadRowLayout";
import { useMemo } from "react";

import { solus } from "../../runtime";

const EMPTY_LAYOUT = {};

export function useThreadRowLayout() {
  const stored = useDevicePreference(solus.devicePreferences, sessionRowLayoutPreference) ?? EMPTY_LAYOUT;
  return useMemo(
    () =>
      withoutSidebarRowItem(
        resolveSidebarRowLayout(stored, MOBILE_DEFAULT_STORED_LAYOUT),
        "terminals",
      ),
    [stored],
  );
}
