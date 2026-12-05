import { EnvironmentId } from "@t3tools/contracts";
import { useMemo } from "react";
import { hostQuery } from "./host-query";
import { solus } from "./runtime";
import { useHostQueryRead } from "./use-host-settings-read";

/**
 * The vault of one host (docs/plans/password-vault.md §9): its items with names
 * only, the key protection, and 1Password. One read for Settings → Vault and the
 * `request_secret` card. It reads again on `vault.changed`, when the app returns,
 * and after a reconnect (`hostQuery`). Only the machine owner gets an answer.
 */
const vaultState = hostQuery(async (hostId, _input: null) => {
  const connection = solus.connections.connection(hostId);
  if (connection?.state.readiness !== "ready") throw new Error("Reconnect to this host.");
  return connection.api.vaultList();
}, 0);

export function useVault(hostId: string, enabled = true) {
  const environmentId = EnvironmentId.make(hostId);
  const source = useMemo(() => vaultState({ environmentId, input: null }), [environmentId]);
  return useHostQueryRead(environmentId, source, "vault.changed", enabled);
}
