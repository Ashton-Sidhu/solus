import type { Integration, IntegrationPlace } from "@solus/contracts/integration-types";
import { squashAtomCommandFailure } from "@t3tools/client-runtime/state/runtime";
import { EnvironmentId } from "@t3tools/contracts";
import { AsyncResult } from "effect/reactivity";
import { useState } from "react";
import { useListened } from "@solus-mobile/app/app-context";
import type { AppBarMenu, AppBarMenuItem } from "../components/ui/AppBar.types";
import * as Dialog from "../components/ui/Dialog";
import { useAtomCommand } from "../state/use-atom-command";
import { hostCommand } from "./host-command";
import { hostQuery } from "./host-query";
import {
  mcpProjectMenuState,
  mcpProjectMenuStatus,
  mcpServerRowDetail,
  mcpThreadPlace,
  type McpPlaceServers,
} from "./mcp-project-menu";
import { solus } from "./runtime";
import { useHostQueryRead } from "./use-host-settings-read";

/** The person's MCP servers and the host's keys of one place, read again on `integration.changed`. */
const mcpPlaceServers = hostQuery(async (hostId, place: IntegrationPlace): Promise<McpPlaceServers> => {
  const connection = solus.connections.connection(hostId);
  if (connection?.state.readiness !== "ready") throw new Error("Reconnect to this host.");
  const [integrations, keys] = await Promise.all([
    connection.api.integrationList(),
    connection.api.integrationPlace(place),
  ]);
  return { integrations, keys };
}, 0);

/** The switch of a place: the request goes alone, as the contract requires. */
const switchInPlace = hostCommand(
  "mcp:switch-in-place",
  "host.use",
  async (
    environmentId,
    input: { integrationId: string; place: IntegrationPlace; enabled: boolean },
    registry,
    check,
  ) => {
    const api = solus.connections.connection(environmentId)?.api;
    if (!api) throw new Error("Host disconnected.");
    try {
      const integration = await api.integrationUpdate({
        id: input.integrationId,
        inPlace: { place: input.place, enabled: input.enabled },
      });
      check();
      return integration;
    } finally {
      registry.refresh(mcpPlaceServers({ environmentId, input: input.place }));
    }
  },
);

/** The host's answers to the switches, shown until the next read of the list replaces the one they apply to. */
interface Answers {
  readonly base: McpPlaceServers | undefined;
  readonly byId: ReadonlyMap<string, Integration>;
}

/**
 * The "MCP servers" menu of a project thread's header: the count on in the
 * thread's place (its codebase, else its project), and the switch of each
 * server there (docs/plans/project-mcp-servers.md). Null when the entry is hidden.
 */
export function useMcpProjectMenu(
  hostId: string,
  codebaseId: string | null | undefined,
  projectRoot: string | null,
): AppBarMenu | null {
  const environmentId = EnvironmentId.make(hostId);
  const connected = useListened(solus.connections.changes, () => solus.connections.state(hostId)?.readiness === "ready");
  const mayUse = useListened(solus.connections.changes, () => solus.connections.may(hostId, "host.use"));
  const place = mcpThreadPlace(codebaseId, projectRoot);
  const read = useHostQueryRead(
    environmentId,
    // With no place the read is off; the stand-in place only names an atom.
    mcpPlaceServers({ environmentId, input: place ?? { projectPath: "~" } }),
    "integration.changed",
    !!place && mayUse,
  );
  const sendSwitch = useAtomCommand(switchInPlace, { reportFailure: false });
  const [saving, setSaving] = useState<ReadonlyMap<string, boolean>>(new Map());
  const [answers, setAnswers] = useState<Answers>({ base: undefined, byId: new Map() });

  const shown = read.data ?? undefined;
  const data = shown && answers.base === shown && answers.byId.size > 0
    ? { ...shown, integrations: shown.integrations.map((entry) => answers.byId.get(entry.id) ?? entry) }
    : shown;
  const state = mcpProjectMenuState({ place, connected, mayUse, read: { data, error: read.error }, saving });
  if (state.kind === "hidden" || !place) return null;

  const turn = async (integration: Integration, placeName: string, target: IntegrationPlace, isOn: boolean) => {
    const base = shown;
    setSaving((current) => new Map(current).set(integration.id, isOn));
    const result = await sendSwitch({
      environmentId,
      input: { integrationId: integration.id, place: target, enabled: isOn },
    });
    setSaving((current) => {
      const next = new Map(current);
      next.delete(integration.id);
      return next;
    });
    if (AsyncResult.isSuccess(result)) {
      setAnswers((current) => ({
        base,
        byId: new Map(current.base === base ? current.byId : []).set(result.value.id, result.value),
      }));
    } else if (AsyncResult.isFailure(result)) {
      const error = squashAtomCommandFailure(result);
      Dialog.alert(
        isOn ? `Could not turn on ${integration.name} in ${placeName}` : `Could not turn off ${integration.name} in ${placeName}`,
        error instanceof Error ? error.message : undefined,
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
