import { isChat } from "@solus/contracts/chat";
import type { Integration, IntegrationPlace, IntegrationPlaceKeys } from "@solus/contracts/integration-types";
import {
  isOnInScope,
  isOwnInScope,
  isReplacedInScope,
  joinsScope,
  mcpScopeOf,
  mcpServersInScope,
  ownLabel,
  type McpScope,
} from "@solus/client-core/mcp-scope";
import { isUnsupportedMethodError } from "@solus-mobile/features/settings/integrations";

/**
 * The MCP switch of an open thread (docs/plans/project-mcp-servers.md,
 * "Codebases" and "Clients"): the person's servers that can join the runs of
 * the thread's place, each with its switch for that place only. The place is
 * the session's codebase when it has one (decision 9), else its project.
 */

/** One host read: the person's MCP servers and the host's keys of the place (`integrationPlace`). */
export interface McpPlaceServers {
  readonly integrations: readonly Integration[];
  readonly keys: IntegrationPlaceKeys;
}

/** The place of a thread: its codebase, else its project folder. A chat has no place. */
export function mcpThreadPlace(codebaseId: string | null | undefined, projectRoot: string | null): IntegrationPlace | null {
  if (projectRoot && isChat(projectRoot)) return null;
  if (codebaseId) return { codebaseId };
  return projectRoot ? { projectPath: projectRoot } : null;
}

export interface McpProjectServerRow {
  readonly integration: Integration;
  /** "All projects", "This project", "This codebase", or the name of the member project that has the server. */
  readonly availableIn: string;
  readonly isOn: boolean;
  /** A server for all projects that a more specific server of the same name replaces in this place. */
  readonly isReplaced: boolean;
  readonly isSaving: boolean;
}

export type McpProjectMenuState =
  /**
   * A chat, an older host, no access, or a place with no server. Before the
   * first read answers, nothing is known, so the menu does not show (as the
   * desktop project panel).
   */
  | { readonly kind: "hidden" }
  | { readonly kind: "offline" }
  | {
      readonly kind: "ready";
      readonly scope: McpScope;
      readonly onCount: number;
      readonly servers: readonly McpProjectServerRow[];
    };

/** The server with the switch of the scope set as the person chose. */
function withSwitch(integration: Integration, scope: McpScope, isOn: boolean): Integration {
  const key = scope.kind === "project" ? scope.projectKey : scope.codebaseId;
  const field = scope.kind === "project" ? "offInProjects" : "offInCodebases";
  const off = (integration[field] ?? []).filter((entry) => entry !== key);
  return { ...integration, [field]: isOn ? off : [...off, key] };
}

function availableIn(integration: Integration, scope: McpScope): string {
  if (isOwnInScope(integration, scope)) return ownLabel(scope);
  if (integration.projectKey === undefined) return "All projects";
  // A member project's server in a codebase.
  const member = scope.kind === "codebase"
    ? scope.members.find((entry) => entry.projectKey === integration.projectKey)
    : undefined;
  return member?.name ?? integration.projectName ?? "All projects";
}

export function mcpProjectMenuState(input: {
  /** The place of the thread (`mcpThreadPlace`); null for a chat. */
  readonly place: IntegrationPlace | null;
  readonly connected: boolean;
  readonly mayUse: boolean;
  readonly read: { readonly data?: McpPlaceServers | undefined; readonly error?: string | undefined };
  /** The switches sent and not yet answered, by integration id: the state the person chose. */
  readonly saving: ReadonlyMap<string, boolean>;
}): McpProjectMenuState {
  const { place, read } = input;
  if (!place || !input.mayUse) return { kind: "hidden" };
  if (read.error !== undefined && isUnsupportedMethodError(read.error)) return { kind: "hidden" };
  if (!read.data) return { kind: "hidden" };
  const scope = mcpScopeOf(read.data.keys);
  const inScope = mcpServersInScope(read.data.integrations, scope);
  if (inScope.length === 0) return { kind: "hidden" };
  if (!input.connected) return { kind: "offline" };
  const chosen = read.data.integrations.map((integration) => {
    const saving = input.saving.get(integration.id);
    return saving === undefined ? integration : withSwitch(integration, scope, saving);
  });
  const rows = mcpServersInScope(chosen, scope)
    .sort((a, b) => a.name.localeCompare(b.name, undefined, { sensitivity: "base" }))
    .map((integration) => ({
      row: {
        integration,
        availableIn: availableIn(integration, scope),
        isOn: isOnInScope(integration, scope),
        isReplaced: isReplacedInScope(integration, chosen, scope),
        isSaving: input.saving.has(integration.id),
      } satisfies McpProjectServerRow,
      joins: joinsScope(integration, chosen, scope),
    }));
  return {
    kind: "ready",
    scope,
    onCount: rows.filter((entry) => entry.joins).length,
    servers: rows.map((entry) => entry.row),
  };
}

/** The line at the top of the menu. */
export function mcpProjectMenuStatus(state: McpProjectMenuState): string | null {
  switch (state.kind) {
    case "hidden":
      return null;
    case "offline":
      return "Host offline";
    case "ready":
      return `${state.onCount} on in ${state.scope.name}`;
  }
}

/** The second line of a server's row. */
export function mcpServerRowDetail(row: McpProjectServerRow): string {
  if (row.isSaving) return row.isOn ? "Turning on…" : "Turning off…";
  if (row.isReplaced) return "Replaced here";
  return row.availableIn;
}
