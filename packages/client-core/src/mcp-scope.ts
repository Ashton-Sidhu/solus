import type { Project } from '@solus/contracts/projects'
import type { Integration, IntegrationPlace, IntegrationPlaceKeys, IntegrationPlaceMember } from '@solus/contracts/integration-types'
import { worktreeProjectRoot, type FolderEntry } from '@solus/contracts/types'

export type McpScope =
  | { kind: 'folder'; path: string; name: string; folderKey: string }
  | { kind: 'project'; projectId: string; name: string; members: readonly IntegrationPlaceMember[] }

export function mcpScopeOf(keys: IntegrationPlaceKeys): McpScope {
  return keys.kind === 'folder'
    ? { kind: 'folder', path: keys.path, name: keys.name, folderKey: keys.folderKey }
    : { kind: 'project', projectId: keys.projectId, name: keys.name, members: keys.members }
}

export function mcpPlaceOf(scope: McpScope): IntegrationPlace {
  return scope.kind === 'folder' ? { projectPath: scope.path } : { projectId: scope.projectId }
}

export function mcpPlaceKey(place: IntegrationPlace): string {
  return 'projectPath' in place ? `folder:${place.projectPath}` : `project:${place.projectId}`
}

export function isForAllProjects(integration: Integration): boolean {
  return integration.folderKey === undefined && integration.projectId === undefined
}

function memberKeys(scope: Extract<McpScope, { kind: 'project' }>): Set<string> {
  return new Set(scope.members.map((member) => member.folderKey))
}

export function mcpServersInScope<T extends Integration>(integrations: readonly T[], scope: McpScope | null): T[] {
  if (!scope) return [...integrations]
  if (scope.kind === 'folder') {
    return integrations.filter((integration) => integration.projectId === undefined && (integration.folderKey === undefined || integration.folderKey === scope.folderKey))
  }
  const members = memberKeys(scope)
  return integrations.filter((integration) => integration.projectId === scope.projectId
    || (integration.projectId === undefined && (integration.folderKey === undefined || members.has(integration.folderKey))))
}

export function isOnInScope(integration: Integration, scope: McpScope): boolean {
  return scope.kind === 'folder'
    ? !(integration.offInFolders ?? []).includes(scope.folderKey)
    : !(integration.offInProjects ?? []).includes(scope.projectId)
}

export function isOwnInScope(integration: Integration, scope: McpScope): boolean {
  return scope.kind === 'folder' ? integration.folderKey === scope.folderKey : integration.projectId === scope.projectId
}

export function isReplacedInScope(integration: Integration, integrations: readonly Integration[], scope: McpScope): boolean {
  if (!isForAllProjects(integration)) return false
  const name = integration.name.toLowerCase()
  const sameName = (other: Integration) => other.id !== integration.id && !isForAllProjects(other) && other.name.toLowerCase() === name
  if (scope.kind === 'folder') return !isOnInScope(integration, scope) && integrations.some((other) => sameName(other) && other.folderKey === scope.folderKey)
  return mcpServersInScope(integrations, scope).some((other) => sameName(other) && isOnInScope(other, scope))
}

export function joinsScope(integration: Integration, integrations: readonly Integration[], scope: McpScope): boolean {
  return isOnInScope(integration, scope) && !(scope.kind === 'project' && isReplacedInScope(integration, integrations, scope))
}

export interface McpPlaceChoice {
  kind: 'folder' | 'project'
  id: string
  name: string
  place: IntegrationPlace
  isOn: boolean
  isHome: boolean
}

export function mcpPlaceChoices(integration: Integration, folders: readonly FolderEntry[], projects: readonly Project[]): McpPlaceChoice[] {
  const offInFolders = new Set(integration.offInFolders ?? [])
  const offInProjects = new Set(integration.offInProjects ?? [])
  return [
    ...folders.map((folder): McpPlaceChoice => ({
      kind: 'folder', id: folder.key, name: folder.folderName, place: { projectPath: folder.path },
      isOn: !offInFolders.has(folder.key), isHome: integration.folderKey === folder.key,
    })),
    ...projects.filter((project) => project.deletedAt === null).map((project): McpPlaceChoice => ({
      kind: 'project', id: project.id, name: project.name, place: { projectId: project.id },
      isOn: !offInProjects.has(project.id), isHome: integration.projectId === project.id,
    })),
  ]
}

export function availabilityLabel(integration: Integration, choices: readonly McpPlaceChoice[]): string {
  if (isForAllProjects(integration)) {
    const offCount = choices.filter((choice) => !choice.isOn).length
    return offCount ? `All projects · ${offCount} off` : 'All projects'
  }
  const name = integration.projectName ?? integration.folderName ?? 'One place'
  return choices.some((choice) => choice.isHome && !choice.isOn) ? `${name} · off` : name
}

export function mayMoveServer(integration: Integration, toPlace: boolean, mayRunCommands: boolean): boolean {
  if (integration.kind !== 'stdio' || mayRunCommands) return true
  return toPlace && integration.folderKey === undefined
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
  return 'This project'
}

export function mcpListPlace(projectId: string | null | undefined, workingDirectory: string | undefined): IntegrationPlace | undefined {
  if (projectId) return { projectId }
  return workingDirectory ? { projectPath: worktreeProjectRoot(workingDirectory) } : undefined
}
