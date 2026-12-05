import type { Issue } from '@solus/contracts/task-types'
import { existingTaskId } from './session-draft.svelte'
import type { WorkspaceContext } from './workspace.context.svelte'
import { homeHost, projectRoot, runHost } from './run-location'
import { canDriveSession } from '../sharing/resource-roles'

type SessionTaskLinkWorkspace = Pick<WorkspaceContext, 'sessionFor' | 'issuesStore'>

export function issuesOfTab(workspace: SessionTaskLinkWorkspace, tabId: string): Issue[] {
  const session = workspace.sessionFor(tabId)
  if (!session) return []
  const linked = workspace.issuesStore.tasksForSession(session.id)
  if (linked.length) return linked
  const aimed = workspace.issuesStore.peek(existingTaskId(session.task))
  return aimed ? [aimed] : []
}

export async function linkTabToTask(workspace: SessionTaskLinkWorkspace, tabId: string, task: Issue): Promise<void> {
  const session = workspace.sessionFor(tabId)
  if (!session) return
  const model = workspace.issuesStore.get(task.id)
  const sessionId = session.id
  if (session.agentSessionId) {
    const taskServerId = model.serverId ?? homeHost(session.run)
    const execution = runHost(session.run) === taskServerId
      ? null
      : {
          serverId: runHost(session.run),
          provider: session.run.provider ?? undefined,
          projectRoot: projectRoot(session.run),
        }
    await model.linkSession(sessionId, execution, taskServerId)
  }
  session.task = { kind: 'existing', issueId: task.id }
}

export async function unlinkTabFromIssue(workspace: SessionTaskLinkWorkspace, tabId: string, task: Issue): Promise<void> {
  const session = workspace.sessionFor(tabId)
  if (!session) return
  const model = workspace.issuesStore.get(task.id)
  if (model.sessions.some((link) => link.sessionId === session.id)) await model.unlinkSession(session.id)
  if (existingTaskId(session.task) === task.id) session.task = { kind: 'none' }
}

type IssuePageLinkWorkspace = SessionTaskLinkWorkspace & Pick<WorkspaceContext, 'router' | 'chatTabIn' | 'tabOrder'>

export type IssuePageSessionLink =
  | { kind: 'link' | 'unlink'; tabId: string }
  | { kind: 'pick' }

function mayLinkTab(workspace: SessionTaskLinkWorkspace, tabId: string): boolean {
  const session = workspace.sessionFor(tabId)
  return !!session && canDriveSession(runHost(session.run), session.id)
}

export function tabsLinkableTo(workspace: IssuePageLinkWorkspace, taskId: string): string[] {
  return workspace.tabOrder.filter(
    (tabId) => mayLinkTab(workspace, tabId) && !issuesOfTab(workspace, tabId).some((task) => task.id === taskId),
  )
}

export function issuePageSessionLink(workspace: IssuePageLinkWorkspace, taskId: string): IssuePageSessionLink {
  const tabId = workspace.chatTabIn(workspace.router.leadingPane.id)
  if (!tabId || !mayLinkTab(workspace, tabId)) return { kind: 'pick' }
  const linked = issuesOfTab(workspace, tabId).some((task) => task.id === taskId)
  return { kind: linked ? 'unlink' : 'link', tabId }
}
