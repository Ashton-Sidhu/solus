import type { Codebase } from '@solus/contracts/codebases'
import type { Integration, IntegrationPlace, IntegrationPlaceKeys, IntegrationPlaceMember } from '@solus/contracts/integration-types'
import { worktreeProjectRoot, type ProjectEntry } from '@solus/contracts/types'

export type McpScope =
  | { kind: 'project'; path: string; name: string; projectKey: string }
  | { kind: 'codebase'; codebaseId: string; name: string; members: readonly IntegrationPlaceMember[] }

export function mcpScopeOf(keys: IntegrationPlaceKeys): McpScope {
  return keys.kind === 'project'
    ? { kind: 'project', path: keys.path, name: keys.name, projectKey: keys.projectKey }
    : { kind: 'codebase', codebaseId: keys.codebaseId, name: keys.name, members: keys.members }
}

export function mcpPlaceOf(scope: McpScope): IntegrationPlace {
  return scope.kind === 'project' ? { projectPath: scope.path } : { codebaseId: scope.codebaseId }
}

export function mcpPlaceKey(place: IntegrationPlace): string {
  return 'projectPath' in place ? `project:${place.projectPath}` : `codebase:${place.codebaseId}`
}

export function isForAllProjects(integration: Integration): boolean {
  return integration.projectKey === undefined && integration.codebaseId === undefined
}

function memberKeys(scope: Extract<McpScope, { kind: 'codebase' }>): Set<string> {
  return new Set(scope.members.map((member) => member.projectKey))
}

export function mcpServersInScope<T extends Integration>(integrations: readonly T[], scope: McpScope | null): T[] {
  if (!scope) return [...integrations]
  if (scope.kind === 'project') {
    return integrations.filter((integration) => integration.codebaseId === undefined && (integration.projectKey === undefined || integration.projectKey === scope.projectKey))
  }
  const members = memberKeys(scope)
  return integrations.filter((integration) => integration.codebaseId === scope.codebaseId
    || (integration.codebaseId === undefined && (integration.projectKey === undefined || members.has(integration.projectKey))))
}

export function isOnInScope(integration: Integration, scope: McpScope): boolean {
  return scope.kind === 'project'
    ? !(integration.offInProjects ?? []).includes(scope.projectKey)
    : !(integration.offInCodebases ?? []).includes(scope.codebaseId)
}

export function isOwnInScope(integration: Integration, scope: McpScope): boolean {
  return scope.kind === 'project' ? integration.projectKey === scope.projectKey : integration.codebaseId === scope.codebaseId
}

export function isReplacedInScope(integration: Integration, integrations: readonly Integration[], scope: McpScope): boolean {
  if (!isForAllProjects(integration)) return false
  const name = integration.name.toLowerCase()
  const sameName = (other: Integration) => other.id !== integration.id && !isForAllProjects(other) && other.name.toLowerCase() === name
  if (scope.kind === 'project') return !isOnInScope(integration, scope) && integrations.some((other) => sameName(other) && other.projectKey === scope.projectKey)
  return mcpServersInScope(integrations, scope).some((other) => sameName(other) && isOnInScope(other, scope))
}

export function joinsScope(integration: Integration, integrations: readonly Integration[], scope: McpScope): boolean {
  return isOnInScope(integration, scope) && !(scope.kind === 'codebase' && isReplacedInScope(integration, integrations, scope))
}

export interface McpPlaceChoice {
  kind: 'project' | 'codebase'
  id: string
  name: string
  place: IntegrationPlace
  isOn: boolean
  isHome: boolean
}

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

export function availabilityLabel(integration: Integration, choices: readonly McpPlaceChoice[]): string {
  if (isForAllProjects(integration)) {
    const offCount = choices.filter((choice) => !choice.isOn).length
    return offCount ? `All projects · ${offCount} off` : 'All projects'
  }
  const name = integration.codebaseName ?? integration.projectName ?? 'One place'
  return choices.some((choice) => choice.isHome && !choice.isOn) ? `${name} · off` : name
}

export function mayMoveServer(integration: Integration, toPlace: boolean, mayRunCommands: boolean): boolean {
  if (integration.kind !== 'stdio' || mayRunCommands) return true
  return toPlace && integration.projectKey === undefined
}

export function isCheckedIn(integration: Integration, choice: McpPlaceChoice): boolean {
  return choice.isOn && (isForAllProjects(integration) || choice.isHome)
}

export type McpCheckChange =
  | { kind: 'switch'; target: McpPlaceChoice; enabled: boolean }
  | { kind: 'move'; target: McpPlaceChoice }
  | { kind: 'places'; turnOff: McpPlaceChoice[]; turnOn: McpPlaceChoice[] }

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

export function mcpAllProjectsChange(choices: readonly McpPlaceChoice[]): McpCheckChange {
  return { kind: 'places', turnOff: [], turnOn: choices.filter((choice) => !choice.isOn) }
}

export function mayMakeChange(integration: Integration, change: McpCheckChange, mayRunCommands: boolean): boolean {
  if (change.kind === 'switch') return true
  return mayMoveServer(integration, change.kind === 'move', mayRunCommands)
}

export function ownLabel(scope: McpScope): string {
  return scope.kind === 'project' ? 'This project' : 'This codebase'
}

export function mcpListPlace(codebaseId: string | null | undefined, workingDirectory: string | undefined): IntegrationPlace | undefined {
  if (codebaseId) return { codebaseId }
  return workingDirectory ? { projectPath: worktreeProjectRoot(workingDirectory) } : undefined
}
