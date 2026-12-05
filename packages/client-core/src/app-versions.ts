import type { AppRevisionView, AppVersionView } from '@solus/contracts/apps'
import type { Attribution } from '@solus/contracts/user'


export type AppRevisionPosition = 'ahead' | 'live' | 'behind'

export interface AppChangeLogEntry {
  revision: AppRevisionView
  position: AppRevisionPosition
  versions: AppVersionView[]
  canDeploy: boolean
  restorable: AppVersionView | null
}

export interface AppLiveState {
  live: AppVersionView | null
  building: AppVersionView | null
  rolledBackFrom: AppVersionView | null
  ahead: AppRevisionView[]
}

export type AppDeployEventKind = 'deploy' | 'rollback' | 'roll-forward' | 'failed' | 'building'

export interface AppDeployEvent {
  kind: AppDeployEventKind
  at: number
  by: Attribution
  version: AppVersionView
  previous: number | null
  previousRevision: string | null
  isLive: boolean
}

export function canActivate(version: Pick<AppVersionView, 'state'>): boolean {
  return version.state === 'superseded'
}

export function buildingVersion(versions: readonly AppVersionView[]): AppVersionView | null {
  return versions.find((version) => version.state === 'building') ?? null
}

export function shortCommit(commit: string): string {
  return commit.slice(0, 7)
}

function liveRevisionIndex(revisions: readonly AppRevisionView[], live: AppVersionView | null): number {
  const index = live ? revisions.findIndex((revision) => revision.commit === live.revision) : -1
  return index === -1 ? revisions.length : index
}

export function liveState(revisions: readonly AppRevisionView[], versions: readonly AppVersionView[]): AppLiveState {
  const live = versions.find((version) => version.state === 'active') ?? null
  const rolledBackFrom = live
    ? versions.filter((version) => version.state === 'superseded' && version.number > live.number).sort((a, b) => b.number - a.number)[0] ?? null
    : null
  return { live, building: buildingVersion(versions), rolledBackFrom, ahead: revisions.slice(0, liveRevisionIndex(revisions, live)) }
}

export function changeLog(revisions: readonly AppRevisionView[], versions: readonly AppVersionView[]): AppChangeLogEntry[] {
  const liveIndex = liveRevisionIndex(revisions, versions.find((version) => version.state === 'active') ?? null)
  return revisions.map((revision, index) => {
    const built = versions.filter((version) => version.revision === revision.commit).sort((a, b) => b.number - a.number)
    return {
      revision,
      position: index < liveIndex ? 'ahead' : index === liveIndex ? 'live' : 'behind',
      versions: built,
      canDeploy: built.every((version) => version.state === 'failed'),
      restorable: built.find(canActivate) ?? null,
    }
  })
}

export function deployHistory(versions: readonly AppVersionView[]): AppDeployEvent[] {
  const revisionOf = new Map(versions.map((version) => [version.number, version.revision]))
  const events: AppDeployEvent[] = []
  for (const version of versions) {
    if (version.state === 'failed' || version.state === 'building') {
      events.push({ kind: version.state, at: version.createdAt, by: version.createdBy, version, previous: null, previousRevision: null, isLive: false })
      continue
    }
    version.activations.forEach((activation, index) => {
      const kind: AppDeployEventKind = index === 0 ? 'deploy' : activation.previous !== null && version.number < activation.previous ? 'rollback' : 'roll-forward'
      events.push({ kind, at: activation.at, by: activation.by, version, previous: activation.previous, previousRevision: activation.previous === null ? null : revisionOf.get(activation.previous) ?? null, isLive: false })
    })
  }
  events.sort((a, b) => b.at - a.at || b.version.number - a.version.number)
  const newestActivation = events.find((event) => event.kind !== 'failed' && event.kind !== 'building')
  if (newestActivation?.version.state === 'active') newestActivation.isLive = true
  return events
}

export function lastActivation(version: AppVersionView): { at: number; by: Attribution } {
  return version.activations.at(-1) ?? { at: version.createdAt, by: version.createdBy }
}

export function activationDirection(target: number, live: number | null): 'rollback' | 'roll-forward' {
  return live !== null && target < live ? 'rollback' : 'roll-forward'
}

export function activationLabel(target: number, live: number | null): string {
  return activationDirection(target, live) === 'rollback' ? `Roll back to v${target}` : `Roll forward to v${target}`
}

export function activationConfirmation(target: number, live: number | null) {
  return {
    title: `${activationLabel(target, live)}?`,
    message: `Version ${target} runs from now. Its data is not rewound: what later versions wrote stays as it is.`,
  }
}

export function deployEventTitle(event: Pick<AppDeployEvent, 'kind' | 'version'>): string {
  const name = `v${event.version.number}`
  switch (event.kind) {
    case 'deploy': return `Deployed ${name}`
    case 'rollback': return `Rolled back to ${name}`
    case 'roll-forward': return `Rolled forward to ${name}`
    case 'failed': return `${name} failed`
    case 'building': return `Building ${name}`
  }
}

export function deployEventDetail(event: Pick<AppDeployEvent, 'kind' | 'previous' | 'version'>): string {
  switch (event.kind) {
    case 'deploy': return event.previous === null ? 'The first version that ran' : `Replaced v${event.previous}`
    case 'rollback':
    case 'roll-forward': return event.previous === null ? 'No version ran before' : `From v${event.previous}`
    case 'failed': return event.version.error ?? 'The build or the start failed. The version before it still runs.'
    case 'building': return 'The host builds this version now.'
  }
}

export function revisionStatsText(stats: AppRevisionView['stats']): string {
  if (stats.files === 0) return 'No file changed'
  return `${stats.files === 1 ? '1 file' : `${stats.files} files`} · +${stats.additions} −${stats.deletions}`
}
