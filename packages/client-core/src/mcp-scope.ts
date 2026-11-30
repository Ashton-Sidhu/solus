import type { Codebase } from '@solus/contracts/codebases'
import type { Integration, IntegrationPlace, IntegrationPlaceKeys, IntegrationPlaceMember } from '@solus/contracts/integration-types'
import { worktreeProjectRoot, type ProjectEntry } from '@solus/contracts/types'

/**
 * Where an MCP server is available and where it is on, as every client shows
 * it (docs/plans/project-mcp-servers.md). A scope is a project or a codebase,
 * as the host resolved it (`integrationPlace`, decision 11): a client gives a
 * key no meaning of its own. Null is all projects. Desktop, web, and mobile
 * share these rules.
 */
export type McpScope =
  | { kind: 'project'; path: string; name: string; projectKey: string }
  | { kind: 'codebase'; codebaseId: string; name: string; members: readonly IntegrationPlaceMember[] }

/** The scope of the host's answer. */
export function mcpScopeOf(keys: IntegrationPlaceKeys): McpScope {
  return keys.kind === 'project'
    ? { kind: 'project', path: keys.path, name: keys.name, projectKey: keys.projectKey }
    : { kind: 'codebase', codebaseId: keys.codebaseId, name: keys.name, members: keys.members }
}

/** The place a request names for the scope: the project's folder, or the codebase's id. */
export function mcpPlaceOf(scope: McpScope): IntegrationPlace {
  return scope.kind === 'project' ? { projectPath: scope.path } : { codebaseId: scope.codebaseId }
}

/** A stable text for a place, for a cache key or an equality test. */
export function mcpPlaceKey(place: IntegrationPlace): string {
  return 'projectPath' in place ? `project:${place.projectPath}` : `codebase:${place.codebaseId}`
}

/** Whether the server is available in every project, not in one project or codebase. */
export function isForAllProjects(integration: Integration): boolean {
  return integration.projectKey === undefined && integration.codebaseId === undefined
}

function memberKeys(scope: Extract<McpScope, { kind: 'codebase' }>): Set<string> {
  return new Set(scope.members.map((member) => member.projectKey))
}

/**
 * The servers of a scope: every one for all projects; for a project, the
 * servers for all projects and its own; for a codebase, the servers for all
 * projects, its own, and the project servers of its members (decision 9).
 */
export function mcpServersInScope<T extends Integration>(integrations: readonly T[], scope: McpScope | null): T[] {
  if (!scope) return [...integrations]
  if (scope.kind === 'project') {
    return integrations.filter((integration) => integration.codebaseId === undefined && (integration.projectKey === undefined || integration.projectKey === scope.projectKey))
  }
  const members = memberKeys(scope)
  return integrations.filter((integration) => integration.codebaseId === scope.codebaseId
    || (integration.codebaseId === undefined && (integration.projectKey === undefined || members.has(integration.projectKey))))
}

/** Whether the switch of the scope is on for the server. */
export function isOnInScope(integration: Integration, scope: McpScope): boolean {
  return scope.kind === 'project'
    ? !(integration.offInProjects ?? []).includes(scope.projectKey)
    : !(integration.offInCodebases ?? []).includes(scope.codebaseId)
}

/** Whether the server is the scope's own: available in that project or codebase only. */
export function isOwnInScope(integration: Integration, scope: McpScope): boolean {
  return scope.kind === 'project' ? integration.projectKey === scope.projectKey : integration.codebaseId === scope.codebaseId
}

/**
 * A server for all projects that a more specific server of the same name
 * replaces in the scope. In a project, it is off there and the project has its
 * own server of that name (decision 6). In a codebase, a server of the codebase
 * or of a member with that name is on there (decision 10).
 */
export function isReplacedInScope(integration: Integration, integrations: readonly Integration[], scope: McpScope): boolean {
  if (!isForAllProjects(integration)) return false
  const name = integration.name.toLowerCase()
  const sameName = (other: Integration) => other.id !== integration.id && !isForAllProjects(other) && other.name.toLowerCase() === name
  if (scope.kind === 'project') return !isOnInScope(integration, scope) && integrations.some((other) => sameName(other) && other.projectKey === scope.projectKey)
  return mcpServersInScope(integrations, scope).some((other) => sameName(other) && isOnInScope(other, scope))
}

/** Whether the server joins the runs of the scope. */
export function joinsScope(integration: Integration, integrations: readonly Integration[], scope: McpScope): boolean {
  return isOnInScope(integration, scope) && !(scope.kind === 'codebase' && isReplacedInScope(integration, integrations, scope))
}

/**
 * One project or codebase of the host, as the "where it runs" picker lists it:
 * where the server can be limited to, and its switch there.
 */
export interface McpPlaceChoice {
  kind: 'project' | 'codebase'
  /** The project key or the codebase id. */
  id: string
  name: string
  place: IntegrationPlace
  /** The switch of the place: the server is not turned off there. */
  isOn: boolean
  /** The server is available in this place only. */
  isHome: boolean
}

/**
 * The listed projects and the live codebases, each with the server's switch
 * there. A key that the host no longer lists, and a deleted codebase, are left out.
 */
export function mcpPlaceChoices(integration: Integration, projects: readonly ProjectEntry[], codebases: readonly Codebase[]): McpPlaceChoice[] {
  const offInProjects = new Set(integration.offInProjects ?? [])
  const offInCodebases = new Set(integration.offInCodebases ?? [])
  return [
    ...projects.map((project): McpPlaceChoice => ({
      kind: 'project', id: project.key, name: project.folderName, place: { projectPath: project.path },
      isOn: !offInProjects.has(project.key), isHome: integration.projectKey === project.key,
    })),
    ...codebases.filter((codebase) => codebase.deletedAt === null).map((codebase): McpPlaceChoice => ({
      kind: 'codebase', id: codebase.id, name: codebase.name, place: { codebaseId: codebase.id },
      isOn: !offInCodebases.has(codebase.id), isHome: integration.codebaseId === codebase.id,
    })),
  ]
}

/**
 * The short answer to where a server runs: "All projects", "All projects · 2 off",
 * or the name of its one place ("solus", "solus · off").
 */
export function availabilityLabel(integration: Integration, choices: readonly McpPlaceChoice[]): string {
  if (isForAllProjects(integration)) {
    const offCount = choices.filter((choice) => !choice.isOn).length
    return offCount ? `All projects · ${offCount} off` : 'All projects'
  }
  const name = integration.codebaseName ?? integration.projectName ?? 'One place'
  return choices.some((choice) => choice.isHome && !choice.isOn) ? `${name} · off` : name
}

/**
 * Whether the person may move the server to all projects (`null`) or to one
 * place. A command runs code on the host: only `host.admin` widens where it
 * runs. Anyone who may edit it narrows it, from all projects or a codebase to
 * one place (decision 7).
 */
export function mayMoveServer(integration: Integration, toPlace: boolean, mayRunCommands: boolean): boolean {
  if (integration.kind !== 'stdio' || mayRunCommands) return true
  return toPlace && integration.projectKey === undefined
}

/**
 * Whether the server joins the runs of the place, as its check in the picker
 * shows it: on there, and for a server of one place, that place.
 */
export function isCheckedIn(integration: Integration, choice: McpPlaceChoice): boolean {
  return choice.isOn && (isForAllProjects(integration) || choice.isHome)
}

/**
 * What one check in the picker changes. A server for all projects turns on
 * or off in that place (`switch`). A server of one place moves to the one
 * place that is checked (`move`), or, with two or more checked, becomes
 * available in all projects and is turned off in the places not checked
 * (`places`), so it joins the runs of the checked places only.
 */
export type McpCheckChange =
  | { kind: 'switch'; target: McpPlaceChoice; enabled: boolean }
  | { kind: 'move'; target: McpPlaceChoice }
  | { kind: 'places'; turnOff: McpPlaceChoice[]; turnOn: McpPlaceChoice[] }

/** The change of checking (or clearing) one place. */
export function mcpCheckChange(integration: Integration, choices: readonly McpPlaceChoice[], target: McpPlaceChoice, checked: boolean): McpCheckChange {
  if (isForAllProjects(integration) || target.isHome) return { kind: 'switch', target, enabled: checked }
  const home = choices.find((choice) => choice.isHome && choice.isOn)
  if (!home) return { kind: 'move', target }
  return {
    kind: 'places',
    turnOff: choices.filter((choice) => choice !== target && !choice.isHome && choice.isOn),
    turnOn: [home, target].filter((choice) => !choice.isOn),
  }
}

/** The change of "All projects": available in all projects, and on in every place. */
export function mcpAllProjectsChange(choices: readonly McpPlaceChoice[]): McpCheckChange {
  return { kind: 'places', turnOff: [], turnOn: choices.filter((choice) => !choice.isOn) }
}

/** Whether the person may make the change. Only a widening of a command needs `host.admin` (decision 7). */
export function mayMakeChange(integration: Integration, change: McpCheckChange, mayRunCommands: boolean): boolean {
  if (change.kind === 'switch') return true
  return mayMoveServer(integration, change.kind === 'move', mayRunCommands)
}

/** "This project" or "This codebase": the scope's own server. */
export function ownLabel(scope: McpScope): string {
  return scope.kind === 'project' ? 'This project' : 'This codebase'
}

/**
 * The place whose MCP prompts and resources a composer lists: the session's
 * codebase when it has one (decision 9), else the project of its working
 * directory, shared by every worktree of it. Absent with neither.
 */
export function mcpListPlace(codebaseId: string | null | undefined, workingDirectory: string | undefined): IntegrationPlace | undefined {
  if (codebaseId) return { codebaseId }
  return workingDirectory ? { projectPath: worktreeProjectRoot(workingDirectory) } : undefined
}
