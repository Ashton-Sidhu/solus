import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import type { DevicePreferenceField } from "@solus-mobile/features/preferences/device-preferences";
import {
  settledShelfExpandedPreference,
  snoozedShelfExpandedPreference,
  workingShelfEnabledPreference,
  workingShelfExpandedPreference,
} from "@solus-mobile/features/preferences/device-preference-fields";

import { solus } from "../../runtime";

const toggle = (field: DevicePreferenceField<boolean>) =>
  solus.devicePreferences.set(field, solus.devicePreferences.get(field) !== true);

export function useThreadListV2ShelfPreferences() {
  const preferences = solus.devicePreferences;
  const snoozedShelfExpanded = useDevicePreference(preferences, snoozedShelfExpandedPreference) === true;
  const settledShelfExpanded = useDevicePreference(preferences, settledShelfExpandedPreference) === true;
  const workingShelfEnabled = useDevicePreference(preferences, workingShelfEnabledPreference) !== false;
  const workingShelfExpanded = useDevicePreference(preferences, workingShelfExpandedPreference) === true;

  return {
    loaded: true,
    settledShelfExpanded,
    snoozedShelfExpanded,
    workingShelfEnabled,
    workingShelfExpanded,
    toggleSettledShelf: () => toggle(settledShelfExpandedPreference),
    toggleSnoozedShelf: () => toggle(snoozedShelfExpandedPreference),
    toggleWorkingShelf: () => toggle(workingShelfExpandedPreference),
  } as const;
}
