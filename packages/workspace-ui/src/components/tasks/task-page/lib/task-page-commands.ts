
import type {
  IssueCommentInput,
  IssueLink,
  IssueLinkInput,
  IssueMoveTarget,
  IssueUpdatePatch,
} from '@solus/contracts/task-types'
import { serverConnections } from '@solus/client-core/server-connections'
import type { ClientShellContext, SurfaceContext } from '../../../../contexts'
import { attemptServerId } from '../../../../lib/sessionUtils'
import { requestInputFocus } from '../../../../lib/inputFocus'
import {
  issuePageSessionLink,
  linkTabToTask,
  unlinkTabFromIssue,
} from '../../../../contexts/workspace/session-task-link'
import { copyText, toasts } from '../../../../lib/toasts'
import { PROVIDER_NAMES } from '../../lib/tasks-api'
import { linkedPrNavigationTarget } from './linked-pr-navigation'

interface TaskPageCommandsInput {
  session: SurfaceContext
  shell: ClientShellContext
  taskId: () => string
  projectCwd: () => string | undefined
  onOpenSession: () => ((sessionId: string) => void) | undefined
  onClose: () => void
}

export type TaskPageCommands = ReturnType<typeof createTaskPageCommands>

export interface TaskSessionLinkControl {
  kind: 'link' | 'unlink' | 'pick'
  label: string
  run: () => void
}

export function toastTaskError(action: string, error: Parameters<typeof String>[0]): void {
  toasts.error(`Couldn't ${action}`, {
    description: error instanceof Error ? error.message : String(error),
  })
}

export function createTaskPageCommands(input: TaskPageCommandsInput) {
  const { session, shell } = input
  const store = session.issuesStore
  const task = () => store.get(input.taskId())

  function notifySessionUnavailable(): void {
    toasts.error('Session no longer available', {
      description:
        'This issue still has the session link, but its history is not available on the host that owns it.',
    })
  }

  async function reveal(sessionId: string, background: boolean): Promise<string | null> {
    const workspace = session.workspace
    if (!workspace) return null
    const link = task().sessions.find((candidate) => candidate.sessionId === sessionId)
    const taskServerId = (await task().ownerHost()) ?? serverConnections.defaultServerId()
    const serverId = attemptServerId({
      link: link ?? { executionServerId: null },
      taskServerId: taskServerId ?? null,
    })
    if (!serverId) return null
    return workspace.revealSession(sessionId, serverConnections.resolveId(serverId), { background })
  }

  async function openSessionSplit(sessionId: string): Promise<void> {
    try {
      const tabId = await reveal(sessionId, true)
      if (!tabId) return notifySessionUnavailable()
      const revealed = session.workspace?.sessionFor(tabId)
      if (revealed) session.workspace?.openChatSurface(revealed.id)
    } catch (error) {
      toastTaskError('open this session in a split', error)
    }
  }

  return {
    async save(patch: IssueUpdatePatch): Promise<boolean> {
      try {
        await task().update(patch)
        return true
      } catch (error) {
        toastTaskError('save issue', error)
        return false
      }
    },

    async move(target: IssueMoveTarget): Promise<void> {
      try {
        await task().move(target)
      } catch (error) {
        toastTaskError('move issue', error)
      }
    },

    async refresh(): Promise<void> {
      try {
        await task().loadDetails()
      } catch (error) {
        toastTaskError('refresh issue', error)
      }
    },

    async comment(input: IssueCommentInput): Promise<void> {
      try {
        await task().comment(input)
      } catch (error) {
        toastTaskError('post comment', error)
        throw error
      }
    },

    async retryComment(commentId: string): Promise<void> {
      try {
        await task().retryComment(commentId)
      } catch (error) {
        toastTaskError('send that comment', error)
      }
    },

    async discardComment(commentId: string): Promise<void> {
      try {
        await task().discardComment(commentId)
      } catch (error) {
        toastTaskError('discard that comment', error)
      }
    },

    async copyLink(url: string | null | undefined): Promise<void> {
      if (!url) return
      await copyText(url)
      toasts.success('Link copied')
    },

    deleteDraft(): void {
      if (!task().canDelete) return
      const pending = store.softRemove([task().id])
      if (!pending.length) return
      toasts.undo('Issue deleted', () => store.restorePending(pending), {
        onDismiss: () =>
          store.commitPending(pending).catch((error) => toastTaskError('delete issue', error)),
      })
      input.onClose()
    },

    addLink(link: IssueLinkInput): void {
      void task().link(link).catch((error) => toastTaskError('link this', error))
    },

    removeLink(link: IssueLink): void {
      void store
        .get(link.issueId)
        .unlink(link.kind, link.targetKey, link.targetScope)
        .catch((error) => toastTaskError('unlink this', error))
    },

    async pinArtifact(link: IssueLink, pinned: boolean): Promise<void> {
      try {
        await store.get(link.issueId).link({
          kind: 'work',
          targetScope: link.targetScope,
          targetKey: link.targetKey,
          pinned,
        })
      } catch (error) {
        toastTaskError(pinned ? 'pin the artifact' : 'unpin the artifact', error)
      }
    },

    async attachArtifact(link: IssueLink): Promise<void> {
      try {
        const linkedTask = store.get(link.issueId)
        await linkedTask.attachArtifact(link.targetKey)
        toasts.success(`Preview sent to ${PROVIDER_NAMES[linkedTask.providerId]}`)
      } catch (error) {
        toastTaskError('attach the artifact preview', error)
      }
    },

    openLink(link: IssueLink): void {
      switch (link.kind) {
        case 'work':
          shell.openResource({
            kind: 'work',
            workId: link.targetKey,
            title: link.liveTitle || link.title,
            via: 'click',
          })
          break
        case 'plan':
          void session.workspace?.openPlanModal(`${link.targetScope}__${link.targetKey}`)
          break
        case 'automation':
          session.workspace?.openAutomationBuilder(link.targetKey)
          break
        case 'pr': {
          const number = Number(link.targetKey)
          if (!Number.isFinite(number)) break
          const target = linkedPrNavigationTarget({
            taskServerId: task().serverId,
            taskProjectDirectory: input.projectCwd(),
            linkProjectDirectory: link.targetScope,
          })
          shell.openResource({
            kind: 'pull-request',
            target: { number, title: link.title, url: link.url },
            projectDirectory: target.projectDirectory ?? undefined,
            serverId: target.serverId ?? undefined,
          })
          break
        }
      }
    },

    async openSession(sessionId: string): Promise<void> {
      const openInHost = input.onOpenSession()
      if (openInHost) return openInHost(sessionId)
      if (session.workspace?.hasCompanionPanes) return openSessionSplit(sessionId)
      try {
        const tabId = await reveal(sessionId, false)
        if (!tabId) notifySessionUnavailable()
      } catch (error) {
        toastTaskError('open this session', error)
      }
    },

    openSessionSplit,

    startSession(): void {
      void session.workspace
        ?.opening.openTaskSession(task())
        .catch((error) => toastTaskError('start a session', error))
    },

    sessionLink(): TaskSessionLinkControl | null {
      const workspace = session.workspace
      if (!workspace) return null
      const linking = {
        issuesStore: store,
        tabOrder: workspace.tabOrder,
        router: workspace.router,
        sessionFor: (tabId: string) => workspace.sessionFor(tabId),
        chatTabIn: (paneId: Parameters<typeof workspace.chatTabIn>[0]) => workspace.chatTabIn(paneId),
      }
      const control = issuePageSessionLink(linking, input.taskId())
      if (control.kind === 'pick') {
        return { kind: 'pick', label: 'Link to session…', run: () => (workspace.ui.linkPrompt = { kind: 'task-session', taskId: input.taskId() }) }
      }
      const change = control.kind === 'link' ? linkTabToTask : unlinkTabFromIssue
      return {
        kind: control.kind,
        label: control.kind === 'link' ? 'Link to this session' : 'Unlink from this session',
        run: () => {
          void change(linking, control.tabId, task())
            .then(() => requestInputFocus({ tabId: control.tabId }))
            .catch((error) => toastTaskError(`${control.kind} this session`, error))
        },
      }
    },

    unlinkSession(sessionId: string): void {
      void task()
        .unlinkSession(sessionId)
        .catch((error) => toastTaskError('unlink this session', error))
    },

    async stopSession(sessionId: string, serverId: string): Promise<void> {
      try {
        await serverConnections.apiFor(serverId).stopSession(sessionId)
      } catch (error) {
        toastTaskError('stop session', error)
      }
    },
  }
}
