import { onMount } from 'svelte'
import { LOCAL_SERVER_ID } from '@solus/client-core/known-host'
import { serverConnections } from '@solus/client-core/server-connections'
import type { RunLocation } from '@solus/contracts/types'
import type { WorkspaceContext } from '../../contexts/workspace/workspace.context.svelte'
import { projectsStore, serversStore } from '../../contexts'
import type { ProjectRef } from '../../contexts/projects/project-catalog'
import { requestInputFocus } from '../../lib/inputFocus'
import { toasts } from '../../lib/toasts'
import { hostOnboardingStore } from './host-onboarding.store.svelte'
import type { HostOption, ProjectSource } from './lib/open-project-flow'
import { openProjectStore } from './open-project.store.svelte'
import { moveTabToHost } from './run-on'
import { hasSessionStarted } from '../../lib/sessionUtils'
import { checkoutPlace, openFolder, runHost, checkoutHost } from '../../contexts/workspace/run-location'
import { hostPathBaseName } from '@solus/contracts/host-path'

type PickerIntent = 'dispatch' | 'open-project'

interface DirectoryPickerRequest {
  tabId?: string
  draftId?: string
  requesterId?: string
  serverId?: string
  intent?: PickerIntent | 'add-project' | 'choose-folder'
  onProjectAdded?: (project: ProjectRef) => void
  folderChoice?: DirectoryFolderChoice
}

export interface DirectoryFolderChoice {
  title: string
  action: string
  onChosen: (path: string, serverId: string) => void
}

function folderChoiceOf(request: DirectoryPickerRequest | undefined): DirectoryFolderChoice | undefined {
  return request?.intent === 'choose-folder' ? request.folderChoice : undefined
}

export function createProjectPicker(session: WorkspaceContext) {
  let directoryPickerOpen = $state(false)
  let directoryPickerNewTab = $state(false)
  let directoryPickerTargetTabId = $state<string | undefined>(undefined)
  let directoryPickerDraftId = $state<string | undefined>(undefined)
  let directoryPickerServerIdOverride = $state<string | undefined>(undefined)
  let directoryPickerIntent = $state<PickerIntent>('open-project')
  let directoryPickerForOpenProject = $state(false)
  let directoryPickerForAddProject = $state(false)
  let directoryPickerOnProjectAdded = $state<((project: ProjectRef) => void) | undefined>(undefined)
  let directoryPickerFolderChoice = $state<DirectoryFolderChoice | undefined>(undefined)

  const directoryPickerCreatesTab = $derived(
    directoryPickerNewTab || (!directoryPickerTargetTabId && !!session.activeSession?.agentSessionId),
  )
  const directoryPickerTitle = $derived.by(() => {
    if (directoryPickerForOpenProject) return openProjectStore.browseTitle
    if (directoryPickerFolderChoice) return directoryPickerFolderChoice.title
    if (directoryPickerForAddProject) return 'Open a project'
    return directoryPickerCreatesTab ? 'Open project in a new tab' : 'Change project folder'
  })
  const directoryPickerAction = $derived.by(() => {
    if (directoryPickerForOpenProject) return openProjectStore.browseAction
    if (directoryPickerFolderChoice) return directoryPickerFolderChoice.action
    if (directoryPickerForAddProject) return 'Open'
    return directoryPickerCreatesTab ? 'Open in new tab' : 'Choose'
  })
  const directoryPickerServerId = $derived(
    directoryPickerServerIdOverride ??
      (directoryPickerTargetTabId
        ? runHost(session.sessionFor(directoryPickerTargetTabId)?.run)
        : runHost(session.activeSession?.run)) ??
      serverConnections.runOnHostId() ??
      LOCAL_SERVER_ID,
  )
  const directoryPickerApi = $derived.by(() => {
    if (directoryPickerOpen) return serverConnections.apiFor(directoryPickerServerId)
    const idleServerId = serverConnections.runOnHostId()
    return idleServerId ? serverConnections.apiFor(idleServerId) : undefined
  })
  const directoryPickerHostLabel = $derived(
    directoryPickerServerId === serversStore.activeServer?.id
      ? undefined
      : serversStore.hostFor(directoryPickerServerId)?.label,
  )
  const directoryPickerInitialPath = $derived.by(() => {
    const targetSession = directoryPickerTargetTabId ? session.sessionFor(directoryPickerTargetTabId) : null
    const folder = checkoutPlace(targetSession?.run)
    if (folder?.serverId === directoryPickerServerId && folder.path !== '~') return folder.path
    return undefined
  })

  onMount(() => {
    const directoryPickerHandler = (event: Event) => {
      if (!(event instanceof CustomEvent)) return
      const detail: DirectoryPickerRequest | undefined = event.detail
      const requesterId = detail?.requesterId
      const requesterDraftId =
        requesterId && session.drafts.sessionDrafts.has(requesterId) ? requesterId : undefined
      directoryPickerDraftId = detail?.draftId ?? requesterDraftId
      const targetTabId = detail?.tabId ?? (requesterDraftId ? undefined : requesterId)
      const tab = targetTabId ? session.tabs[targetTabId] : null
      const requestedIntent = detail?.intent ?? 'open-project'
      directoryPickerFolderChoice = folderChoiceOf(detail)
      const opensInNewTab = directoryPickerFolderChoice ? false : tab?.sessionId != null
      directoryPickerNewTab = opensInNewTab
      directoryPickerTargetTabId = opensInNewTab ? undefined : targetTabId
      directoryPickerServerIdOverride = detail?.serverId
      directoryPickerForAddProject = requestedIntent === 'add-project'
      directoryPickerOnProjectAdded = detail?.onProjectAdded
      directoryPickerIntent = requestedIntent === 'dispatch' ? 'dispatch' : 'open-project'
      directoryPickerForOpenProject = false
      directoryPickerOpen = true
    }
    const openProjectHandler = (event: Event) => {
      if (!(event instanceof CustomEvent)) return
      const detail: { tabId?: string; source?: ProjectSource; serverId?: string } | undefined = event.detail
      startOpenProject({ sourceId: detail?.tabId, source: detail?.source, serverId: detail?.serverId })
    }
    window.addEventListener('solus:open-directory-picker', directoryPickerHandler)
    window.addEventListener('solus:open-project', openProjectHandler)
    return () => {
      window.removeEventListener('solus:open-directory-picker', directoryPickerHandler)
      window.removeEventListener('solus:open-project', openProjectHandler)
    }
  })

  async function handleDirectorySelected(dir: string) {
    directoryPickerOpen = false
    const folderChoice = directoryPickerFolderChoice
    if (folderChoice) {
      const chosenServerId = directoryPickerServerId
      directoryPickerFolderChoice = undefined
      directoryPickerTargetTabId = undefined
      directoryPickerServerIdOverride = undefined
      directoryPickerDraftId = undefined
      folderChoice.onChosen(dir, chosenServerId)
      return
    }
    projectsStore.invalidateRecentProjects()
    if (directoryPickerForOpenProject) {
      await finishBrowsedOpenProject(dir)
      return
    }
    if (directoryPickerForAddProject) {
      const addServerId = directoryPickerServerId
      directoryPickerForAddProject = false
      directoryPickerServerIdOverride = undefined
      directoryPickerDraftId = undefined
      const project = projectsStore.addProject(addServerId, serverConnections.apiFor(addServerId), dir)
      const onProjectAdded = directoryPickerOnProjectAdded
      directoryPickerOnProjectAdded = undefined
      if (project) onProjectAdded?.(project)
      return
    }
    projectsStore.addProject(directoryPickerServerId, serverConnections.apiFor(directoryPickerServerId), dir)
    const draftId = directoryPickerDraftId
    directoryPickerDraftId = undefined
    if (draftId) {
      const draft = session.drafts.sessionDrafts.get(draftId)
      const draftHostOverride = directoryPickerServerIdOverride
      const draftIntent = directoryPickerIntent
      directoryPickerServerIdOverride = undefined
      directoryPickerIntent = 'open-project'
      if (draft) {
        draft.moveTo(
          draftHostOverride && runHost(draft.run) !== draftHostOverride
            ? applyHostIntent(draft.run.location, draftHostOverride, dir, draftIntent)
            : openFolder(draft.run.location, { serverId: checkoutHost(draft.run), path: dir }),
        )
        if (draftIntent === 'open-project') draft.task = { kind: 'none' }
        void session.environment.refresh(runHost(draft.run), dir)
      }
      requestInputFocus()
      return
    }
    const targetTabId = directoryPickerTargetTabId
    const overrideServerId = directoryPickerServerIdOverride
    const intent = directoryPickerIntent
    directoryPickerServerIdOverride = undefined
    directoryPickerIntent = 'open-project'
    if (directoryPickerNewTab) {
      directoryPickerNewTab = false
      const draft = session.drafts.openSessionDraft({ freshTask: intent === 'open-project' }, dir)
      if (overrideServerId) draft.moveTo(applyHostIntent(draft.run.location, overrideServerId, dir, intent))
    } else if (
      targetTabId &&
      overrideServerId &&
      runHost(session.sessionFor(targetTabId)?.run) !== overrideServerId
    ) {
      placeTabOnHost(targetTabId, overrideServerId, dir, intent)
    } else {
      await session.config.setBaseDirectory(dir, targetTabId)
    }
    directoryPickerTargetTabId = undefined
    requestInputFocus(targetTabId ? { tabId: targetTabId } : undefined)
  }

  function handleDirectoryPickerClose() {
    directoryPickerOpen = false
    directoryPickerNewTab = false
    directoryPickerTargetTabId = undefined
    directoryPickerDraftId = undefined
    directoryPickerServerIdOverride = undefined
    directoryPickerIntent = 'open-project'
    directoryPickerForAddProject = false
    directoryPickerOnProjectAdded = undefined
    directoryPickerFolderChoice = undefined
    if (directoryPickerForOpenProject) {
      directoryPickerForOpenProject = false
      openProjectStore.back()
      return
    }
    requestInputFocus()
  }

  function placeTabOnHost(tabId: string, serverId: string, path: string, intent: PickerIntent = 'open-project') {
    const tabSession = session.sessionFor(tabId)
    if (!tabSession) return
    moveTabToHost({ workspace: session, tabId, location: applyHostIntent(tabSession.run.location, serverId, path, intent) })
    if (intent === 'open-project') tabSession.task = { kind: 'none' }
  }

  function applyHostIntent(location: RunLocation, serverId: string, path: string, intent: PickerIntent): RunLocation {
    return openFolder(location, { serverId, path }, { keepProject: intent === 'dispatch' })
  }

  function openProjectHosts(): HostOption[] {
    const activeId = serversStore.activeServer?.id
    return [...serversStore.executionServers].sort((a, b) => Number(b.id === activeId) - Number(a.id === activeId))
  }

  function startOpenProject(options: { sourceId?: string; source?: ProjectSource; serverId?: string } = {}) {
    const hosts = openProjectHosts()
    const sourceHostId = options.sourceId ? runHost(session.runFor(options.sourceId)) : undefined
    const projectHostId = session.projectPageScope.kind === 'project'
      ? session.projectPageScope.checkout?.serverId
      : undefined
    const targetServerId = options.serverId
      ?? (options.source === 'new' ? sourceHostId ?? projectHostId : projectHostId ?? sourceHostId)
      ?? serverConnections.runOnHostId()
    openProjectStore.open(hosts, {
      tabId: options.sourceId,
      source: options.source,
      host: hosts.find((host) => host.id === targetServerId),
      onProjectOpened: session.hasProjectPageOpen
        ? (project) => {
            session.scopeOpenProjectPage(project)
          }
        : undefined,
    })
  }

  async function openProjectAtPath(path: string, source: ProjectSource | null) {
    const cloned = source === 'clone' || source === 'github'
    const serverId = openProjectStore.serverId
    const hostLabel = openProjectStore.hostLabel
    const hostIsLocal = openProjectStore.hostIsLocal
    const tabId = openProjectStore.tabId
    const onProjectOpened = openProjectStore.onProjectOpened
    const pushNote = openProjectStore.pushCapabilityNote
    openProjectStore.close()
    if (!serverId) return

    const project = projectsStore.addProject(serverId, serverConnections.apiFor(serverId), path)
    const name = hostPathBaseName(path) || path

    const requesterDraft = tabId ? session.drafts.sessionDrafts.get(tabId) : undefined
    const reusableTabId =
      !requesterDraft && tabId && session.tabs[tabId] && !hasSessionStarted(session.sessionFor(tabId))
        ? tabId
        : null
    if (onProjectOpened && project) {
      onProjectOpened(project)
    } else if (requesterDraft) {
      requesterDraft.moveTo(openFolder(requesterDraft.run.location, { serverId, path }))
      requesterDraft.task = { kind: 'none' }
      void session.environment.refresh(serverId, path)
      requestInputFocus()
    } else if (reusableTabId) {
      placeTabOnHost(reusableTabId, serverId, path)
      requestInputFocus({ tabId: reusableTabId })
    } else {
      const draft = session.drafts.openSessionDraft({ freshTask: true }, path)
      draft.moveTo(openFolder(draft.run.location, { serverId, path }))
      requestInputFocus()
    }

    if (pushNote) {
      const onboardingHost = { id: serverId, label: hostLabel || serverId }
      toasts.info('Git push is not set up', {
        description: pushNote,
        actions: [{ label: 'Set up', onAction: () => hostOnboardingStore.open(onboardingHost) }],
      })
      return
    }

    if (source === 'local' && hostIsLocal) return
    const verb = cloned ? 'Cloned' : source === 'new' ? 'Created' : 'Opened'
    toasts.success(`${verb} ${name} on ${hostLabel || 'host'}`, {
      actions: [{ label: 'Copy path', onAction: () => void navigator.clipboard?.writeText(path) }],
    })
  }

  function browseForOpenProject() {
    if (!openProjectStore.serverId) return
    directoryPickerForOpenProject = true
    directoryPickerFolderChoice = undefined
    directoryPickerForAddProject = false
    directoryPickerOnProjectAdded = undefined
    directoryPickerNewTab = false
    directoryPickerTargetTabId = undefined
    directoryPickerServerIdOverride = openProjectStore.serverId
    directoryPickerIntent = 'open-project'
    directoryPickerOpen = true
  }

  async function finishBrowsedOpenProject(dir: string) {
    directoryPickerForOpenProject = false
    directoryPickerServerIdOverride = undefined
    directoryPickerIntent = 'open-project'
    openProjectStore.back()
    if (openProjectStore.source === 'local') {
      await openProjectAtPath(dir, 'local')
      return
    }
    if (openProjectStore.source === 'new') {
      openProjectStore.newProjectParent = dir
      return
    }
    const clonedPath = await openProjectStore.cloneInto(dir)
    if (clonedPath) await openProjectAtPath(clonedPath, openProjectStore.source)
  }

  return {
    get directoryPickerOpen() { return directoryPickerOpen },
    set directoryPickerOpen(value: boolean) { directoryPickerOpen = value },
    get directoryPickerTitle() { return directoryPickerTitle },
    get directoryPickerAction() { return directoryPickerAction },
    get directoryPickerApi() { return directoryPickerApi },
    get directoryPickerHostLabel() { return directoryPickerHostLabel },
    get directoryPickerServerId() { return directoryPickerServerId },
    get directoryPickerInitialPath() { return directoryPickerInitialPath },
    startOpenProject,
    handleDirectorySelected,
    handleDirectoryPickerClose,
    openProjectAtPath,
    browseForOpenProject,
  }
}
