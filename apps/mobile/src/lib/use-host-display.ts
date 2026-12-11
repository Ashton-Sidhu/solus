import { defaultHostDisplay, displayHosts, toggleHostDisplay, type HostDisplay } from "@solus/client-core/host-display";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { hostDisplayPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { solus } from "../runtime";

export function useHostDisplay() {
  const display = useDevicePreference(solus.devicePreferences, hostDisplayPreference) ?? defaultHostDisplay;
  return {
    ...display,
    rows<T>(rows: readonly T[], idOf: (row: T) => string, showHidden = false) {
      return displayHosts(display, rows, idOf, showHidden);
    },
    toggle(flag: keyof HostDisplay, id: string) {
      const current = solus.devicePreferences.get(hostDisplayPreference) ?? defaultHostDisplay;
      solus.devicePreferences.set(hostDisplayPreference, toggleHostDisplay(current, flag, id));
    },
  };
}
