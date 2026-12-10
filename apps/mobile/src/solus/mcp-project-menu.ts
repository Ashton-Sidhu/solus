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


export interface McpPlaceServers {
  readonly integrations: readonly Integration[];
  readonly keys: IntegrationPlaceKeys;
}

export function mcpThreadPlace(solusProjectId: string | null | undefined, projectRoot: string | null): IntegrationPlace | null {
  if (projectRoot && isChat(projectRoot)) return null;
  if (solusProjectId) return { projectId: solusProjectId };
  return projectRoot ? { projectPath: projectRoot } : null;
}

export interface McpProjectServerRow {
  readonly integration: Integration;
  readonly availableIn: string;
  readonly isOn: boolean;
  readonly isReplaced: boolean;
  readonly isSaving: boolean;
}

export type McpProjectMenuState =
  | { readonly kind: "hidden" }
  | { readonly kind: "offline" }
  | {
      readonly kind: "ready";
      readonly scope: McpScope;
      readonly onCount: number;
      readonly servers: readonly McpProjectServerRow[];
    };

function withSwitch(integration: Integration, scope: McpScope, isOn: boolean): Integration {
  const key = scope.kind === "folder" ? scope.folderKey : scope.projectId;
  const field = scope.kind === "folder" ? "offInFolders" : "offInProjects";
  const off = (integration[field] ?? []).filter((entry) => entry !== key);
  return { ...integration, [field]: isOn ? off : [...off, key] };
}

function availableIn(integration: Integration, scope: McpScope): string {
  if (isOwnInScope(integration, scope)) return ownLabel(scope);
  if (integration.folderKey === undefined) return "All projects";
  const member = scope.kind === "project"
    ? scope.members.find((entry) => entry.folderKey === integration.folderKey)
    : undefined;
  return member?.name ?? integration.folderName ?? "All projects";
}

export function mcpProjectMenuState(input: {
  readonly place: IntegrationPlace | null;
  readonly connected: boolean;
  readonly mayUse: boolean;
  readonly read: { readonly data?: McpPlaceServers | undefined; readonly error?: string | undefined };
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

export function mcpServerRowDetail(row: McpProjectServerRow): string {
  if (row.isSaving) return row.isOn ? "Turning on…" : "Turning off…";
  if (row.isReplaced) return "Replaced here";
  return row.availableIn;
}
