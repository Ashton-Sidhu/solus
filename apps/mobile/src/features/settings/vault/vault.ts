import { solus } from "../../../runtime";
import { useHostRead } from "../use-host-settings-read";

export function useVault(hostId: string, enabled = true) {
  return useHostRead(solus.settingsReads.vault, hostId, null, enabled);
}
