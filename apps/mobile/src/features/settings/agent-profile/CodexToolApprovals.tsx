import { useCallback, useMemo, useSyncExternalStore } from "react";
import { useFocusEffect } from "@react-navigation/native";
import { codexToolApprovalRows, ProviderInstancesClient } from "@solus/client-core/provider-instances";
import type { CodexToolApproval } from "@solus/contracts/provider-instances";
import { useListened } from "@solus-mobile/app/app-context";
import { useHostConnection } from "@solus-mobile/features/hosts/use-host-api";
import type { HostConnection } from "@solus-mobile/features/hosts/host-connections";
import { AppText } from "../../../components/ui/AppText";
import { solus } from "../../../runtime";
import { SettingsRow } from "../components/SettingsRow";
import { SettingsSection } from "../components/SettingsSection";

export function CodexToolApprovals({ hostId, hostLabel }: { hostId: string; hostLabel: string }) {
  const connection = useHostConnection(solus.connections, hostId);
  const scope = useListened(solus.account.changes, () => solus.sessionCache.scope());
  const generation = useListened(solus.connections.changes, () => solus.connections.state(hostId)?.sessionGeneration);
  if (connection?.state.readiness !== "ready" || !solus.connections.may(hostId, "host.use")) return null;
  return <ApprovalList key={JSON.stringify([hostId, scope, generation])} connection={connection} hostLabel={hostLabel} />;
}

function ApprovalList({ connection, hostLabel }: { connection: HostConnection; hostLabel: string }) {
  const client = useMemo(() => new ProviderInstancesClient(() => connection.api), [connection]);
  const view = useSyncExternalStore(client.subscribe, client.current);
  useFocusEffect(useCallback(() => {
    void client.load();
    const stop = connection.events.subscribe("provider-instances.changed", () => void client.load());
    return () => {
      stop();
      client.clear();
    };
  }, [client, connection]));
  const rows = codexToolApprovalRows(view.snapshot);
  const disabled = view.saving || view.loading || !!view.error;
  const revoke = (approvals: CodexToolApproval[]) => {
    if (disabled || !view.snapshot) return;
    void client.write({ expectedRevision: view.snapshot.revision, change: { kind: "revokeCodexTools", approvals } });
  };
  if (!rows.length && !view.loading && !view.error) return null;
  return (
    <SettingsSection title={`Codex tool approvals on ${hostLabel}`} footer="Revoke an approval to ask again on the next call.">
      {view.error ? (
        <SettingsRow icon="arrow.clockwise" label="Retry" value={view.error} valuePosition="below" onPress={() => void client.load()} />
      ) : view.loading ? (
        <AppText className="px-4 py-2 text-foreground-muted">Loading approvals…</AppText>
      ) : null}
      {rows.map(({ approval, description, key }) => (
        <SettingsRow key={key} icon="trash" label={`Revoke ${approval.tool}`} value={description}
          valuePosition="below" disabled={disabled} onPress={() => revoke([approval])} />
      ))}
      {rows.length > 1 && (
        <SettingsRow icon="trash" label={`Revoke all ${rows.length} approvals`} disabled={disabled}
          onPress={() => revoke(rows.map((row) => row.approval))} />
      )}
    </SettingsSection>
  );
}
