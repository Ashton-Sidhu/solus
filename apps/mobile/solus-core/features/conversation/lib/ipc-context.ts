import type { AgentId, IpcContext, PermissionMode, ReasoningEffort, SessionStatus } from '@solus/contracts/types'
import { sessionProjectRoot } from '@solus/contracts/types'
import type { SessionFolder } from '@solus/contracts/codebases'
import type { PersonalSettings } from '@solus/contracts/settings'


export interface ConversationRun {
  sessionId: string
  agentSessionId: string | null
  provider: AgentId
  status: SessionStatus
  workingDirectory: string
  preferredModel: string | null
  reasoningEffort: ReasoningEffort
  contextWindow: number | null
  fastMode: boolean
  permissionMode: PermissionMode
  title: string | null
  organizationId: string | null
  worktreeBaseBranch?: string | null
  projectRoot?: string | null
  codebaseId?: string | null
  noCodebase?: boolean
  worktreeRepositories?: readonly string[] | null
}

export function runProjectRoot(run: Pick<ConversationRun, 'workingDirectory' | 'projectRoot'>): string {
  return sessionProjectRoot({ cwd: run.workingDirectory, projectRoot: run.projectRoot })
}

export type RunSettings = Pick<PersonalSettings, 'defaultPermissionMode' | 'defaultModels' | 'modelOptionsByProvider'>

export const DEFAULT_RUN_SETTINGS: RunSettings = {
  defaultPermissionMode: 'full-access',
  defaultModels: {},
  modelOptionsByProvider: {},
}

export function conversationContext(run: ConversationRun): IpcContext {
  return {
    session: {
      sessionId: run.sessionId,
      provider: run.provider,
      agentSessionId: run.agentSessionId,
      status: run.status,
      workingDirectory: run.workingDirectory,
      projectPath: runProjectRoot(run),
      codebaseId: run.codebaseId ?? null,
      ...(run.noCodebase && !run.codebaseId && { noCodebase: true as const }),
      preferredModel: run.preferredModel,
      reasoningEffort: run.reasoningEffort,
      contextWindow: run.contextWindow,
      fastMode: run.fastMode,
      permissionMode: run.permissionMode,
      gitContext: null,
      worktreeBaseBranch: run.worktreeBaseBranch ?? null,
      worktreeRepositories: run.worktreeBaseBranch && run.worktreeRepositories ? [...run.worktreeRepositories] : null,
      readOnlyReason: null,
      title: run.title,
      organizationId: run.organizationId ?? undefined,
    },
    statusBar: {
      workingDirectory: run.workingDirectory,
      activeAgent: run.provider,
      permissionMode: run.permissionMode,
      model: run.preferredModel ?? '',
      reasoningEffort: run.reasoningEffort,
      defaultReasoningEffort: run.reasoningEffort,
      reasoningLevels: [],
      supportsFastMode: false,
      fastMode: run.fastMode,
      contextWindows: run.contextWindow ? [run.contextWindow] : [],
    },
  }
}

export function sessionFolderContext(context: IpcContext, folder: Pick<SessionFolder, 'path' | 'repositoryPath'>): IpcContext {
  return {
    ...context,
    session: { ...context.session, workingDirectory: folder.path, projectPath: folder.repositoryPath, gitContext: null },
    statusBar: { ...context.statusBar, workingDirectory: folder.path },
  }
}

export function projectContext(projectPath: string, organizationId: string | null): IpcContext {
  return conversationContext({
    sessionId: '',
    agentSessionId: null,
    provider: 'claude-code',
    status: 'idle',
    workingDirectory: projectPath,
    preferredModel: null,
    reasoningEffort: 'medium',
    contextWindow: null,
    fastMode: false,
    permissionMode: 'supervised',
    title: null,
    organizationId,
  })
}

export function implementationMode(defaultMode: PermissionMode): PermissionMode {
  return defaultMode === 'plan' ? 'full-access' : defaultMode
}

export function implementPlanPrompt(plan: { planId: string; sessionId: string; planToolUseId: string; content: string }, note: string): string {
  const params = new URLSearchParams({ planId: plan.planId, sessionId: plan.sessionId, planToolUseId: plan.planToolUseId, status: 'accepted' })
  const title = planTitle(plan.content).replaceAll('[', '\\[').replaceAll(']', '\\]')
  let message = `Implement this plan: [${title}](plan://ref?${params})`
  if (note.trim()) message += `\n\nNotes:\n${note.trim()}`
  return message
}

export function revisePlanPrompt(comment: string): string {
  return `Please revise the plan with these comments:\n\n${comment.trim()}`
}

export function planTitle(content: string): string {
  const match = content.match(/^#{1,2}\s+(.+)$/m)
  if (match?.[1]) return match[1].trim().slice(0, 120)
  const firstLine = content.split(/\r?\n/).find((line) => line.trim().length > 0)
  return (firstLine ?? '').trim().slice(0, 60) || 'Untitled plan'
}
