import { Fragment, useMemo, useState } from "react";
import { Alert, View } from "react-native";
import { DEFAULT_IDLE_STOP_MINUTES, type Integration } from "@solus/contracts/integration-types";
import { commandProcessStatus, IDLE_STOP_CHOICES, idleStopChoiceText } from "@solus/contracts/integrations/command-server";
import { useListened } from "@solus-mobile/app/app-context";
import { availabilityLabel } from "@solus/client-core/mcp-scope";
import { mcpSignInRows } from "@solus/client-core/mcp-sign-in-groups";
import {
  InstalledIntegration,
  connectionMap,
  type ConnectionListState,
} from "@solus-mobile/features/settings/integrations";
import { AppText } from "../../../components/ui/AppText";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { Menu } from "../../../components/ui/Menu";
import { Button } from "../../../components/ui/Button";
import { ListRowLayout } from "../../../components/ui/ListRowLayout";
import { SettingsRow } from "../components/SettingsRow";
import { SettingsSection } from "../components/SettingsSection";
import { solus } from "../../../runtime";
import { useHostRead } from "../use-host-settings-read";

export function InstalledMcpServers({ hostId, hostLabel }: { hostId: string; hostLabel: string }) {
  const installed = useHostRead(solus.settingsReads.mcpServers, hostId, null);
  const connections = useHostRead(solus.settingsReads.mcpConnections, hostId, null);
  const state = useMemo<ConnectionListState>(() => {
    if (connections.error) return { kind: "error", message: connections.error };
    if (connections.data) return { kind: "loaded", byIntegration: connectionMap(connections.data) };
    return { kind: "loading" };
  }, [connections.data, connections.error]);
  const rows = useMemo(
    () =>
      mcpSignInRows(
        installed.data ?? [],
        state.kind === "loaded" ? state.byIntegration : undefined,
      ),
    [installed.data, state],
  );
  return (
    <SettingsSection title={`Installed on ${hostLabel}`}>
      {installed.error || connections.error ? (
        <SettingsRow
          icon="arrow.clockwise"
          label="Retry"
          value={installed.error ?? connections.error}
          valuePosition="below"
          onPress={() => {
            installed.refresh();
            connections.refresh();
          }}
        />
      ) : null}
      {!installed.error && !rows.length ? (
        <AppText className="px-4 py-2 text-foreground-muted">
          {installed.data ? "No installed MCP servers." : "Loading servers…"}
        </AppText>
      ) : null}
      {rows.map(({ integration, heading }) => {
        const server = new InstalledIntegration(integration);
        return (
          <Fragment key={integration.id}>
            {heading ? (
              <AppText
                accessibilityRole="header"
                textRole="footnote"
                className="px-4 pt-3 font-t3-medium text-foreground-muted"
              >
                {heading}
              </AppText>
            ) : null}
            <ListRowLayout
              label={integration.name}
              description={[
                server.status(state).text,
                availabilityLabel(integration, []),
                server.addressLine,
              ].join(" · ")}
              meta={integration.kind === "stdio" ? (
                <CommandActions hostId={hostId} integration={integration} connections={state} />
              ) : null}
            />
          </Fragment>
        );
      })}
    </SettingsSection>
  );
}

function CommandActions({ hostId, integration, connections }: {
  hostId: string;
  integration: Integration;
  connections: ConnectionListState;
}) {
  const process = useHostRead(solus.settingsReads.mcpProcess, hostId, integration.id);
  const mayRunCommands = useListened(solus.connections.changes, () => solus.connections.may(hostId, "host.admin"));
  if (!process.api) return null;
  if (process.error) {
    return (
      <View className="gap-2">
        <AppText textRole="footnote" className="text-danger-foreground">{process.error}</AppText>
        <Button size="compact" label="Refresh status" onPress={process.refresh} />
      </View>
    );
  }
  const connection = connections.kind === "loaded" ? connections.byIntegration.get(integration.id) : undefined;
  const status = commandProcessStatus({
    facts: process.data?.facts,
    isStarting: process.isRefreshing && !!process.data?.isStarting,
    mayRunCommands,
    needsValues: integration.auth.kind === "env" && connection?.status !== "connected",
    idleStop: integration.idleStop,
  });
  return (
    <View className="gap-2 pt-1">
      <AppText textRole="footnote" className="text-foreground-muted">
        {[status.label, status.blockedReason ?? status.detail].filter(Boolean).join(" · ")}
      </AppText>
      <View className="flex-row flex-wrap gap-2">
        {status.actions.map((action) => (
          <Button
            key={action.kind}
            label={action.kind === "start" ? "Start" : action.label}
            accessibilityLabel={`${action.label} ${integration.name}`}
            size="compact"
            tone={action.kind === "start" || action.kind === "start-again" ? "primary" : "secondary"}
            disabled={!action.isEnabled || (process.isRefreshing && action.kind !== "cancel")}
            onPress={() => void solus.settingsReads.runMcpCommand(hostId, integration.id, action.kind)}
          />
        ))}
      </View>
      <IdleStopField hostId={hostId} integration={integration} canEdit={mayRunCommands && (!integration.role || integration.role === "owner")} />
    </View>
  );
}

function IdleStopField({ hostId, integration, canEdit }: {
  hostId: string;
  integration: Integration;
  canEdit: boolean;
}) {
  const [saving, setSaving] = useState(false);
  const idleStop = integration.idleStop ?? DEFAULT_IDLE_STOP_MINUTES;
  const value = idleStopChoiceText(idleStop);
  const field = (
    <View className="min-h-11 flex-row flex-wrap items-center gap-2">
      <AppText textRole="footnote" className="text-foreground-muted">Stop when idle</AppText>
      <AppText textRole="footnote">{saving ? "Saving…" : value}</AppText>
      {canEdit && !saving ? <SymbolView name="chevron.down" size={14} tintColorClassName="accent-icon" /> : null}
    </View>
  );
  if (!canEdit || saving) return field;
  return (
    <Menu
      title="Stop when idle"
      accessibilityLabel={`Stop ${integration.name} when idle, ${value}`}
      actions={IDLE_STOP_CHOICES.map(choice => ({
        id: String(choice),
        title: idleStopChoiceText(choice),
        state: choice === idleStop ? "on" : "off",
      }))}
      onPressAction={({ nativeEvent }) => {
        const choice = IDLE_STOP_CHOICES.find(item => String(item) === nativeEvent.event);
        if (choice === undefined || choice === idleStop) return;
        setSaving(true);
        void solus.settingsReads.setMcpIdleStop(hostId, integration.id, choice)
          .catch(error => Alert.alert("Could not change the idle timeout", String(error)))
          .finally(() => setSaving(false));
      }}
    >
      {field}
    </Menu>
  );
}
