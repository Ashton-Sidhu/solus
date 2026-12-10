import type { Place } from '@solus/contracts/types'
import { hostKey } from '@solus/client-core/host-key'
import { hostPathKey } from '@solus/contracts/host-path'
import type { ProjectRef } from '../../../contexts/projects/project-catalog'
import type { SessionEnvironmentStore } from '../../../contexts/git/session-environment.store.svelte'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { checkoutPlace, chooseProject, openFolder, pendingClone, refuseProject, runHost, workingPlace } from '../../../contexts/workspace/run-location'

type SelectionWorkspace = Pick<WorkspaceContext, 'runFor' | 'defaultRunConfig' | 'moveRun' | 'config'>

export async function aimRunAtCheckout(
  workspace: SelectionWorkspace,
  environment: Pick<SessionEnvironmentStore, 'refresh'>,
  sourceId: string,
  checkout: ProjectRef,
): Promise<void> {
  const current = workspace.runFor(sourceId) ?? workspace.defaultRunConfig
  if (checkout.serverId === runHost(current) && !pendingClone(current)) {
    await workspace.config.setBaseDirectory(checkout.projectRoot, sourceId)
    return
  }
  workspace.moveRun(sourceId, openFolder(current.location, { serverId: checkout.serverId, path: checkout.projectRoot }))
  const place = workingPlace(workspace.runFor(sourceId) ?? workspace.defaultRunConfig)
  if (place?.path) void environment.refresh(place.serverId, place.path, { force: true })
}

export interface ProjectSelection {
  projectId: string | null
  root?: Place
}

export async function aimRunAtProject(
  workspace: SelectionWorkspace,
  environment: Pick<SessionEnvironmentStore, 'refresh'>,
  sourceId: string,
  selection: ProjectSelection,
  decisions: ProjectDecisions = projectDecisions,
): Promise<void> {
  if (selection.root) {
    await aimRunAtCheckout(workspace, environment, sourceId, { serverId: selection.root.serverId, projectRoot: selection.root.path })
  }
  const run = workspace.runFor(sourceId)
  if (!run) return
  const place = checkoutPlace(run)
  if (place) decisions.note(sourceId, place)
  workspace.moveRun(sourceId, selection.projectId
    ? chooseProject(run.location, selection.projectId)
    : refuseProject(run.location, true))
}

export class ProjectDecisions {
  private readonly decidedFor = new Map<string, string>()

  isDecided(sourceId: string, folder: Place): boolean {
    return this.decidedFor.get(sourceId) === placeKey(folder)
  }

  note(sourceId: string, folder: Place): void {
    this.decidedFor.set(sourceId, placeKey(folder))
  }
}

function placeKey(place: Place): string {
  return hostKey(place.serverId, hostPathKey(place.path))
}

export const projectDecisions = new ProjectDecisions()
