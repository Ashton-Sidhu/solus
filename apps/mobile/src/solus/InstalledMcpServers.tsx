import { Fragment, useMemo } from "react";
import type { HostApi } from "@solus/client-core/host-api";
import { availabilityLabel } from "@solus/client-core/mcp-scope";
import { mcpSignInRows } from "@solus/client-core/mcp-sign-in-groups";
import {
  InstalledIntegration,
  connectionMap,
  type ConnectionListState,
} from "@solus-mobile/features/settings/integrations";
import { AppText } from "../components/ui/AppText";
import { ListRowLayout } from "../components/ui/ListRowLayout";
import { SettingsRow } from "../features/settings/components/SettingsRow";
import { SettingsSection } from "../features/settings/components/SettingsSection";
import { useHostSettingsRead } from "./use-host-settings-read";

const installedServers = (api: HostApi) => api.integrationList();
const serverConnections = (api: HostApi) => api.integrationConnectionList();

export function InstalledMcpServers({ hostId, hostLabel }: { hostId: string; hostLabel: string }) {
  const installed = useHostSettingsRead(hostId, installedServers, "integration.changed");
  const connections = useHostSettingsRead(
    hostId,
    serverConnections,
    "integration.connectionChanged",
  );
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
            />
          </Fragment>
        );
      })}
    </SettingsSection>
  );
}
