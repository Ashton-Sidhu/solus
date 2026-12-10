import { onMount } from 'svelte'
import { serverConnections } from '@solus/client-core/server-connections'
import { hostPathBaseName } from '@solus/contracts/host-path'
import type { WorkspaceContext } from '../../contexts/workspace/workspace.context.svelte'
import { foldersStore, serversStore } from '../../contexts'
import type { ProjectRef } from '../../contexts/projects/project-catalog'
import { checkoutPlace, openFolder, runHost } from '../../contexts/workspace/run-location'
import { requestInputFocus } from '../../lib/inputFocus'
import { projectsStore, type CreatedProject, type ReadyProject } from '../../contexts/projects/projects.store.svelte'
import { hasSessionStarted } from '../../lib/sessionUtils'
import { toasts } from '../../lib/toasts'
import { aimRunAtProject } from '../input/lib/project-selection'
import { hostOnboardingStore } from './host-onboarding.store.svelte'
import type { ChosenFolder, FolderOutcome, HostOption, OpenProjectRequest } from './lib/open-project-flow'
import { openProjectStore } from './open-project.store.svelte'
import { moveTabToHost } from './run-on'

const OUTCOME_VERBS = { opened: 'Opened', cloned: 'Cloned' } satisfies Record<FolderOutcome, string>

export function createProjectPicker(session: WorkspaceContext) {
  onMount(() => {
    const openProjectHandler = (event: Event) => {
      if (!(event instanceof CustomEvent)) return
      const request: OpenProjectRequest | undefined = event.detail ?? undefined
      startOpenProject(request)
    }
    window.addEventListener('solus:open-project', openProjectHandler)
    return () => window.removeEventListener('solus:open-project', openProjectHandler)
  })

  function openProjectHosts(onlyServerId: string | undefined): HostOption[] {
    const activeId = serversStore.activeServer?.id
    return serversStore.executionServers
      .filter((server) => !onlyServerId || server.id === onlyServerId)
      .sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId))
  }

  function preferredHostId({ source, movesSource }: OpenProjectRequest, sourceHostId: string | undefined): string | null {
    const scope = session.projectPageScope
    const projectHostId = scope.kind === 'project' ? scope.checkout?.serverId : undefined
    const startsFromSource = source === 'new' || movesSource
    return (startsFromSource ? sourceHostId ?? projectHostId : projectHostId ?? sourceHostId) ?? serverConnections.runOnHostId()
  }

  function startOpenProject(request: OpenProjectRequest = {}): void {
    const { tabId, source, folder, movesSource } = request
    const machines = openProjectHosts(folder?.onlyServerId)
    const sourceRun = tabId ? session.runFor(tabId) : undefined
    const targetServerId = request.serverId ?? preferredHostId(request, runHost(sourceRun))
    const host = machines.find((machine) => machine.id === targetServerId) ?? machines[0]
    const sourceFolder = checkoutPlace(sourceRun)
    const onProjectOpened = request.onProjectOpened
      ?? (session.hasProjectPageOpen && !movesSource ? (project: ProjectRef) => session.scopeOpenProjectPage(project) : undefined)

    openProjectStore.open(machines, {
      host,
      source,
      folder,
      initialPath: sourceFolder?.serverId === host?.id && sourceFolder?.path !== '~' ? sourceFolder?.path : undefined,
      onChosen: (chosen) => {
        foldersStore.invalidateRecentProjects(chosen.serverId)
        if (folder) folder.onFolder(chosen.path, chosen.serverId)
        else openChosenProject(chosen, tabId, onProjectOpened)
      },
      onProjectCreated: (created) => {
        if (request.onProjectCreated) request.onProjectCreated(created)
        else void openCreatedProject(created, tabId, onProjectOpened)
      },
      onDismissed: () => {
        if (request.onDismissed) request.onDismissed()
        else requestInputFocus(tabId && session.tabs[tabId] ? { tabId } : undefined)
      },
      onBackgroundFailure: (failure) => toasts.error(failure.title, { description: failure.detail }),
    })
  }

  function openChosenProject(
    chosen: ChosenFolder,
    sourceId: string | undefined,
    onProjectOpened: ((project: ProjectRef) => void) | undefined,
  ): void {
    const { serverId, path } = chosen
    const project = foldersStore.addProject(serverId, serverConnections.apiFor(serverId), path)
    const sourceDraft = sourceId ? session.drafts.sessionDrafts.get(sourceId) : undefined
    const sourceSession = sourceId && session.tabs[sourceId] ? session.sessionFor(sourceId) : undefined
    if (onProjectOpened && project) {
      onProjectOpened(project)
    } else if (sourceDraft) {
      sourceDraft.moveTo(openFolder(sourceDraft.run.location, { serverId, path }))
      sourceDraft.task = { kind: 'none' }
      void session.environment.refresh(serverId, path)
      requestInputFocus()
    } else if (sourceId && sourceSession && !hasSessionStarted(sourceSession)) {
      moveTabToHost({ workspace: session, tabId: sourceId, location: openFolder(sourceSession.run.location, { serverId, path }) })
      sourceSession.task = { kind: 'none' }
      requestInputFocus({ tabId: sourceId })
    } else {
      const draft = session.drafts.openSessionDraft({ freshTask: true }, path)
      draft.moveTo(openFolder(draft.run.location, { serverId, path }))
      requestInputFocus()
    }
    announceProject(chosen)
  }

  async function openCreatedProject(
    created: CreatedProject,
    sourceId: string | undefined,
    onProjectOpened: ((project: ProjectRef) => void) | undefined,
  ): Promise<void> {
    const { folder, savedId } = created
    requestInputFocus(sourceId && session.tabs[sourceId] ? { tabId: sourceId } : undefined)
    if (folder && savedId) {
      await startInProject({ folder, savedId }, sourceId, onProjectOpened)
      return
    }
    toasts.info(`Cloning ${created.cloneNames.join(', ')}`, { description: `${created.name} opens here when it is on the host.` })
    const ready = await created.whenCloned
    if (!ready) {
      toasts.error(`Solus could not clone ${created.name}`, {
        description: projectsStore.setUpProgressOf(created.projectId)?.problems.join('\n'),
        actions: [{ label: 'Open project', onAction: () => session.router.navigate({ name: 'projects', params: { projectId: created.projectId } }) }],
      })
      return
    }
    if (sourceId && isUnstarted(sourceId)) await startInProject(ready, sourceId, onProjectOpened)
    else {
      toasts.success(`${created.name} is ready`, {
        actions: [{ label: 'New session', onAction: () => void startInProject(ready, undefined, onProjectOpened) }],
      })
    }
  }

  function isUnstarted(sourceId: string): boolean {
    if (session.drafts.sessionDrafts.has(sourceId)) return true
    const source = session.tabs[sourceId] ? session.sessionFor(sourceId) : undefined
    return !!source && !hasSessionStarted(source)
  }

  async function startInProject(
    { folder, savedId }: ReadyProject,
    sourceId: string | undefined,
    onProjectOpened: ((project: ProjectRef) => void) | undefined,
  ): Promise<void> {
    foldersStore.invalidateRecentProjects(folder.serverId)
    const project = foldersStore.addProject(folder.serverId, serverConnections.apiFor(folder.serverId), folder.path)
    if (onProjectOpened && project) {
      onProjectOpened(project)
      return
    }
    const targetId = sourceId && isUnstarted(sourceId) ? sourceId : session.drafts.openSessionDraft({ freshTask: true }, folder.path).id
    const target = session.drafts.sessionDrafts.get(targetId) ?? session.sessionFor(targetId)
    if (target) target.task = { kind: 'none' }
    await aimRunAtProject(session, session.environment, targetId, { projectId: savedId, root: folder })
    requestInputFocus(session.tabs[targetId] ? { tabId: targetId } : undefined)
  }

  function announceProject({ serverId, hostLabel, hostIsLocal, path, outcome, pushNote }: ChosenFolder): void {
    if (pushNote) {
      const onboardingHost = { id: serverId, label: hostLabel || serverId }
      toasts.info('Git push is not set up', {
        description: pushNote,
        actions: [{ label: 'Set up', onAction: () => hostOnboardingStore.open(onboardingHost) }],
      })
      return
    }
    if (outcome === 'opened' && hostIsLocal) return
    toasts.success(`${OUTCOME_VERBS[outcome]} ${hostPathBaseName(path) || path} on ${hostLabel || 'host'}`, {
      actions: [{ label: 'Copy path', onAction: () => void navigator.clipboard?.writeText(path) }],
    })
  }

  return { startOpenProject }
}
