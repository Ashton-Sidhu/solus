import type { RunConfig, RunLocation } from '@solus/contracts/types'
import type { ProjectRef } from '../../../contexts/projects/project-catalog'
import { isChat } from '@solus/contracts/chat'
import { checkoutPlace, dispatchTo, newChatLocation, openFolder, projectHome } from '../../../contexts/workspace/run-location'

export type RunOnHostAction =
  | { kind: 'current' }
  | { kind: 'checkout'; path: string }
  | { kind: 'clone' }
  | { kind: 'choose-folder' }
  | { kind: 'chat' }

export interface RunOnHostInput {
  hostId: string
  selectedHostId: string
  run: RunConfig
  checkouts: readonly ProjectRef[]
  cloneRepoKey: string | null
}

export function runOnHostAction(input: RunOnHostInput): RunOnHostAction {
  if (input.hostId === input.selectedHostId) return { kind: 'current' }
  const place = checkoutPlace(input.run)
  if (!place || isChat(place.path)) return { kind: 'chat' }
  const path = checkoutPathOn(input.run, input.hostId, input.checkouts)
  if (path) return { kind: 'checkout', path }
  return input.cloneRepoKey ? { kind: 'clone' } : { kind: 'choose-folder' }
}

export function runOnHostLocation(
  location: RunLocation,
  serverId: string,
  action: RunOnHostAction,
  cloneRepoKey: string | null,
): RunLocation {
  switch (action.kind) {
    case 'current': return location
    case 'checkout': return openFolder(location, { serverId, path: action.path }, { keepProject: true })
    case 'clone': return cloneRepoKey ? dispatchTo(location, serverId, cloneRepoKey) : location
    case 'chat': return newChatLocation(serverId)
    case 'choose-folder': return openFolder(location, { serverId, path: '~' })
  }
}

export function checkoutPathOn(run: RunConfig, hostId: string, checkouts: readonly ProjectRef[]): string | null {
  const home = projectHome(run)
  if (home && home.serverId === hostId && home.path !== '~') return home.path
  return checkouts.find((checkout) => checkout.serverId === hostId)?.projectRoot ?? null
}

export interface HostOrganizationMark {
  organizationId: string
  name: string
  initial: string
}

export function hostOrganizationMarks(
  organizationIds: readonly string[] | undefined,
  organizations: readonly { organizationId: string; name: string }[],
): HostOrganizationMark[] {
  if (!organizationIds?.length) return []
  return organizations
    .filter((organization) => organizationIds.includes(organization.organizationId))
    .map(({ organizationId, name }) => ({ organizationId, name, initial: name.trim().charAt(0).toUpperCase() || '?' }))
}

export function runHasProject(
  projectDir: string | null | undefined,
  runsSessions: boolean,
): boolean {
  return !!projectDir && projectDir !== '~' && runsSessions && !isChat(projectDir)
}

export function listRunOnHosts<Host>(
  hosts: readonly Host[],
  actionFor: (host: Host) => RunOnHostAction,
  hasProject: boolean,
): Host[] {
  const rank = (kind: RunOnHostAction['kind']) => kind === 'current' ? 0 : kind === 'checkout' ? 1 : 2
  return hosts
    .map((host, index) => ({ host, index, kind: actionFor(host).kind }))
    .filter(({ kind }) => !hasProject || kind !== 'choose-folder')
    .sort((a, b) => rank(a.kind) - rank(b.kind) || a.index - b.index)
    .map(({ host }) => host)
}
