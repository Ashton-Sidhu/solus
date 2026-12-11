import { useIsFocused } from "@react-navigation/native";
import type { Integration, IntegrationPlace } from "@solus/contracts/integration-types";
import { useState } from "react";
import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { settle } from "@solus-mobile/lib/settle";
import type { AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import * as Dialog from "../../components/ui/Dialog";
import {
  mcpProjectMenuState,
  mcpProjectMenuStatus,
  mcpServerRowDetail,
  mcpThreadPlace,
} from "./mcp-project-menu";
import { solus } from "../../runtime";

async function switchInPlace(
  hostId: string,
  input: { integrationId: string; place: IntegrationPlace; enabled: boolean },
): Promise<Integration> {
  if (!solus.connections.may(hostId, "host.use")) throw new Error("This connection cannot change MCP servers.");
  const connection = solus.connections.connection(hostId);
  if (connection?.state.readiness !== "ready") throw new Error("Host disconnected.");
  const key = solus.settingsReads.mcpPlaceServers.key(hostId, input.place);
  try {
    const integration = await connection.api.integrationUpdate({
      id: input.integrationId,
      inPlace: { place: input.place, enabled: input.enabled },
    });
    solus.settingsReads.mcpPlaceServers.patch(key, (servers) => ({
      ...servers,
      integrations: servers.integrations.map((entry) => (entry.id === integration.id ? integration : entry)),
    }));
    return integration;
  } finally {
    void solus.settingsReads.mcpPlaceServers.refresh(key);
  }
}

export function useMcpProjectMenu(
  hostId: string,
  solusProjectId: string | null | undefined,
  projectRoot: string | null,
  enabled = true,
): AppBarMenu | null {
  const focused = useIsFocused();
  const connected = useListened(solus.connections.changes, () => solus.connections.state(hostId)?.readiness === "ready");
  const mayUse = useListened(solus.connections.changes, () => solus.connections.may(hostId, "host.use"));
  const place = mcpThreadPlace(solusProjectId, projectRoot);
  const read = useHostQuery(
    solus.settingsReads.mcpPlaceServers,
    enabled && focused && place && mayUse ? solus.settingsReads.mcpPlaceServers.key(hostId, place) : null,
  );
  const [saving, setSaving] = useState<ReadonlyMap<string, boolean>>(new Map());

  const state = mcpProjectMenuState({
    place,
    connected,
    mayUse,
    read: { data: read.data ?? undefined, error: read.error?.message },
    saving,
  });
  if (state.kind === "hidden" || !place) return null;

  const turn = async (integration: Integration, placeName: string, target: IntegrationPlace, isOn: boolean) => {
    setSaving((current) => new Map(current).set(integration.id, isOn));
    const result = await settle(() =>
      switchInPlace(hostId, { integrationId: integration.id, place: target, enabled: isOn }),
    );
    setSaving((current) => {
      const next = new Map(current);
      next.delete(integration.id);
      return next;
    });
    if (!result.ok) {
      Dialog.alert(
        isOn ? `Could not turn on ${integration.name} in ${placeName}` : `Could not turn off ${integration.name} in ${placeName}`,
        result.error instanceof Error ? result.error.message : undefined,
      );
    }
  };

  const notice = (id: string, title: string): AppBarMenuItem => ({ id, title, disabled: true, onPress: () => {} });
  const items: AppBarMenuItem[] =
    state.kind === "offline"
      ? [notice("mcp-offline", "Connect to this host to change its MCP servers.")]
      : state.servers.map((row) => ({
            id: `mcp-${row.integration.id}`,
            title: row.integration.name,
            subtitle: mcpServerRowDetail(row),
            selected: row.isOn,
            disabled: row.isSaving,
            onPress: () => void turn(row.integration, state.scope.name, place, !row.isOn),
          }));
  return {
    title: "MCP servers",
    icon: "point.3.connected.trianglepath.dotted",
    status: mcpProjectMenuStatus(state) ?? undefined,
    separateBackground: false,
    items,
  };
}
