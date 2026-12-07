import { useAtomValue } from "@effect/atom-react";
import { defaultHostDisplay, displayHosts, toggleHostDisplay, type HostDisplay } from "@solus/client-core/host-display";
import { AsyncResult } from "effect/reactivity";
import { mobilePreferencesAtom, saveMobilePreferences } from "../state/preferences";
import { useAtomCommand } from "../state/use-atom-command";

export function useHostDisplay() {
  const preferences = useAtomValue(mobilePreferencesAtom);
  const save = useAtomCommand(saveMobilePreferences);
  const display = AsyncResult.isSuccess(preferences) ? preferences.value.hostDisplay ?? defaultHostDisplay : defaultHostDisplay;
  return {
    ...display,
    rows<T>(rows: readonly T[], idOf: (row: T) => string, showHidden = false) {
      return displayHosts(display, rows, idOf, showHidden);
    },
    toggle(flag: keyof HostDisplay, id: string) {
      void save({ transform: (current) => ({
        hostDisplay: toggleHostDisplay(current.hostDisplay ?? defaultHostDisplay, flag, id),
      }) });
    },
  };
}
