import type { GitCheckout, IpcContext, RunConfig, Session } from '@solus/contracts/types'
import type { IssuesStore } from '../tasks/tasks.store.svelte'
import type { LogicalProject, ProjectPageScope, ProjectRef } from '../projects/project-catalog'
import type { ListProjectOption } from '../../components/ui/list-page/list-page'
import type { WorksStore, WorkListing } from '../works/works.store.svelte'
import type { OutboxStore } from '../outbox/outbox.store.svelte'
import type { AutomationsStore } from '../automations/automations.store.svelte'
import type { PlanStore } from '../plans/plan.store.svelte'
import type { presenceStore } from '../presence/presence.store.svelte'
import type { HostApi } from '@solus/client-core/host-api'
import type { SettingsContext } from './settings.context.svelte'
import type { WorkspaceContext } from '../workspace/workspace.context.svelte'
import type { SessionOpening } from '../workspace/session-opening'
import type { SessionDrafts } from '../workspace/session-drafts.svelte'
import type { PrReviewActions } from '../workspace/pr-review-actions'
import type { PaneId } from '../workspace/routing/location'
import type { Via } from '@solus/contracts/analytics-events'
import { createAppContext } from './create-app-context'

export interface SurfaceContext {
  readonly settings: SettingsContext
  readonly issuesStore: IssuesStore
  readonly worksStore: WorksStore
  readonly outboxStore: OutboxStore
  readonly automationsStore: AutomationsStore
  readonly planStore: PlanStore
  apiForSession(sessionId: string): HostApi
  readonly presence?: Pick<typeof presenceStore, 'currentUserId'>
  readonly tasksProjectCwd: string | null
  readonly pluginCommands: Session['pluginCommands']
  readonly activeSession: Session | undefined
  sessionForHostSession(sessionId: string, serverId: string | undefined): Session | undefined
  ctxForDirectory(workingDirectory: string): IpcContext
  ctxForEnvironment(workingDirectory: string, gitContext: GitCheckout | null): IpcContext
  readonly ctx: IpcContext
  readonly activeRun: RunConfig | undefined
  readonly activeCheckout: ProjectRef | null
  projectRootOfTask(taskId: string): string | null
  scopePageToCurrentProject(): boolean
  readonly currentProjectKey: string | null
  scopePageToProject(projectKey: string): void
  readonly logicalProjects: LogicalProject[]
  readonly projectScopeOptions: ListProjectOption[]
  projectOptionsFor(projectKeys: Iterable<string>): ListProjectOption[]
  readonly projectPageScope: ProjectPageScope
  setProjectPageScope(scope: ProjectPageScope): void
  goToTask(taskId: string, via?: Via): void
  openTasks(via?: Via): void
  openWork(workId: string): void
  openFolio(via?: Via): void
  closeWork(paneId?: PaneId): void
  requestWorkDelete(work: WorkListing): void
  createBlankWork(type: 'doc' | 'slides'): Promise<void>
  createWorkFromContent(title: string, type: 'doc' | 'slides', content: string): Promise<void>
  readonly workspace: WorkspaceCommands | null
}

export type WorkspaceCommands = Pick<WorkspaceContext,
  | 'router'
  | 'hasCompanionPanes'
  | 'maximizedPaneId'
  | 'activeTabId'
  | 'focusedChatTabId'
  | 'leadingInput'
  | 'tabs'
  | 'tabOrder'
  | 'sessions'
  | 'sessionFor'
  | 'chatTabIn'
  | 'runFor'
  | 'fallbackServerId'
  | 'apiFor'
  | 'ctxFor'
  | 'revealSession'
  | 'openChatSurface'
  | 'notifySessionUnavailable'
  | 'openPlanModal'
  | 'openApp'
  | 'openAppManage'
  | 'openPlanFromDescriptor'
  | 'resumeSessionFromDescriptor'
  | 'loadPlanContent'
  | 'openWork'
  | 'openWorkModal'
  | 'openChatForWork'
  | 'sendMessageToNewWorkSession'
  | 'sendMessageToWorkSession'
  | 'createArtifact'
  | 'openAutomations'
  | 'openAutomationBuilder'
  | 'openInsights'
  | 'openPrs'
  | 'taskComposerRequested'
  | 'issueSourceRequested'
  | 'openRoute'
  | 'warmRoute'
  | 'openUrlInBrowser'
  | 'showSettings'
  | 'ui'
> & {
  readonly drafts: Pick<SessionDrafts, 'openDraft'>
  readonly opening: Pick<SessionOpening, 'resumeSession' | 'openTaskSession' | 'openTaskLinkedSession'>
  readonly prReview: Pick<PrReviewActions, 'openReviewMode'>
}

export const [getSurfaceContext, setSurfaceContext, hasSurfaceContext] =
  createAppContext<SurfaceContext>('surface')
