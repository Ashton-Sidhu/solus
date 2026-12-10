import type { RunConfig, RunLocation, Session } from '@solus/contracts/types'
import type { HostPresence } from '@solus/client-core/host-facts'
import { hostCatalog } from '@solus/client-core/host-catalog'
import { solusApiId } from '@solus/contracts/uplink'
import type { ProjectLocation } from '../app/settings.context.svelte'
import { LOCAL_ORGANIZATION_ID } from '../../lib/organization-filter'
import { checkoutPlace, fileTasksOn, newChatLocation, openFolder, projectHome, runHost } from './run-location'
export function knownHostsAreAuthoritative(): boolean {
  return hostCatalog.listState() === 'ready' && hostCatalog.directoryState() === 'ready'
}

export const GONE_MACHINE_READ_ONLY_REASON = 'This machine was removed. Its conversation is read-only.'

export const LOCAL_HOST_OFF_READ_ONLY_REASON = 'The local host is off. Turn it on in Settings → Hosts to open this conversation.'

export const RUNNER_NOT_HERE_READ_ONLY_REASON = 'Read only: the machine that ran this session is not on this device.'

export const CLOUD_COPY_READ_ONLY_REASON = 'Cloud copy. Connect a machine to continue this session.'

export function readsOnlyFromCloud(session: Pick<Session, 'readOnlyReason'>): boolean {
  return session.readOnlyReason === RUNNER_NOT_HERE_READ_ONLY_REASON || session.readOnlyReason === CLOUD_COPY_READ_ONLY_REASON
}

export function recordHomeOf(session: Pick<Session, 'organizationId'>): string | null {
  const organizationId = session.organizationId
  return organizationId && organizationId !== LOCAL_ORGANIZATION_ID ? solusApiId(organizationId) : null
}

export interface MachineReferenceOwner {
  settings: { lastProject: ProjectLocation | null; setLayout(key: 'lastProject', value: null): void }
  unstartedRuns(): { run: RunConfig; moveTo(next: RunLocation): void }[]
  startedTabs(): { run: RunConfig; close(): void; copyHostIds?: readonly string[]; runOn?(serverId: string): void }[]
  readonly defaultRunConfig: RunConfig
  projects: { hostIds(): string[]; forgetHost(serverId: string): void }
}

export function reconcileMachineReferences(
  owner: MachineReferenceOwner,
  presenceOf: (serverId: string) => HostPresence,
  hasMachine: () => boolean,
  isTurnedOff: (serverId: string) => boolean = () => false,
): void {
  const isGone = (serverId: string) => presenceOf(serverId) === 'gone'
  const lastProject = owner.settings.lastProject
  if (lastProject && isGone(lastProject.serverId)) owner.settings.setLayout('lastProject', null)

  for (const serverId of owner.projects.hostIds()) {
    if (isGone(serverId)) owner.projects.forgetHost(serverId)
  }

  for (const tab of owner.startedTabs()) {
    if (!isGone(runHost(tab.run)) || isTurnedOff(runHost(tab.run))) continue
    const copyHostId = tab.copyHostIds?.find((serverId) => !isGone(serverId))
    if (copyHostId && tab.runOn) tab.runOn(copyHostId)
    else tab.close()
  }

  const orphaned = owner.unstartedRuns().filter(({ run }) => isGone(runHost(run)))
  if (orphaned.length === 0 || !hasMachine()) return
  const fallback = owner.defaultRunConfig
  for (const { run, moveTo } of orphaned) {
    const home = projectHome(run)
    const fallbackPlace = checkoutPlace(fallback)
    const moved = fallbackPlace ? openFolder(run.location, fallbackPlace) : newChatLocation(runHost(fallback))
    moveTo(!home || isGone(home.serverId) ? moved : fileTasksOn(moved, home.serverId))
  }
}
