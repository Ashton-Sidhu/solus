import type { AgentId, GitCheckout, ReasoningEffort, Session } from '@solus/contracts/types'
import type { WorkspaceContext } from './workspace.context.svelte'
import { formatDiffInlineComments } from './session.utils'
import { toasts } from '../../lib/toasts'
import { checkoutGit, checkoutPlace, folderLocation, runDirectoryName, projectHome, runHost } from './run-location'

function targetSession(ctx: WorkspaceContext, tabId?: string) {
  return ctx.sessionFor(tabId ?? ctx.activeTabId)
}

function clearDiffFeedback(session: Session): void {
  session.diffComments.splice(0, session.diffComments.length)
  session.diffCommentDraft = null
  session.diffGeneralComment = ''
}

// `sendMessage` explains its other refusals itself.
function refusalText(session: Session): string | null {
  if (session.readOnlyReason) return session.readOnlyReason
  return session.status === 'connecting' ? 'Wait until the session is connected.' : null
}

export function submitDiffFeedback(ctx: WorkspaceContext, generalComment: string, tabId?: string): boolean {
  const session = targetSession(ctx, tabId)
  if (!session) return false
  const inlineComments = session.diffComments
  if (!generalComment && inlineComments.length === 0) return false

  const parts: string[] = []
  if (generalComment) parts.push(generalComment)
  if (inlineComments.length > 0) {
    parts.push(`Inline comments:\n${formatDiffInlineComments(inlineComments)}`)
  }

  const refusal = refusalText(session)
  if (!ctx.dispatch.sendMessage(parts.join('\n\n'), undefined, tabId)) {
    if (refusal) toasts.error("Couldn't send the comments", { description: refusal })
    return false
  }
  clearDiffFeedback(session)
  return true
}

export async function submitDiffFeedbackToNewSession(ctx: WorkspaceContext, opts: {
  generalComment: string
  filePath: string | null
  diffText: string
  branchContext?: string
  provider?: AgentId
  modelConfig?: { modelId: string | null; reasoningEffort: ReasoningEffort; fastMode: boolean }
  useWorktree?: boolean
  sessionTarget?: {
    workingDirectory: string
    gitContext: GitCheckout | null
    serverId?: string
  }
  sourceTabId?: string
}): Promise<boolean> {
  const { generalComment, filePath, diffText, branchContext } = opts
  const sourceTabId = opts.sourceTabId ?? ctx.activeTabId
  const session = targetSession(ctx, sourceTabId)
  const inlineComments = session?.diffComments ?? []
  if (!generalComment && inlineComments.length === 0) return false

  const workingDirectory = opts.sessionTarget?.workingDirectory ?? checkoutPlace(session?.run)?.path
  const gitContext = opts.sessionTarget
    ? opts.sessionTarget.gitContext
    : checkoutGit(session?.run) ?? null
  const serverId = opts.sessionTarget?.serverId ?? runHost(session?.run)
  const newTabId = await ctx.createTab(workingDirectory, {
    gitContext,
    serverId,
    sourceId: sourceTabId,
  })
  const newSession = ctx.sessionFor(newTabId)
  if (newSession) {
    newSession.run.location = folderLocation(
      { serverId: runHost(newSession.run), path: workingDirectory ?? runDirectoryName(newSession.run) },
      {
        git: gitContext ? { ...gitContext } : null,
        project: session && !opts.sessionTarget ? projectHome(session.run) ?? undefined : undefined,
        newWorktree: opts.useWorktree ? { baseBranch: checkoutGit(session?.run)?.targetBranch ?? null } : null,
      },
    )
  }
  if (newSession) newSession.task = { kind: 'none' }
  if (newSession && opts.provider) newSession.run.provider = opts.provider
  if (newSession && opts.modelConfig) {
    newSession.run.modelConfig.modelId = opts.modelConfig.modelId
    newSession.run.modelConfig.reasoningEffort = opts.modelConfig.reasoningEffort
    newSession.run.modelConfig.fastMode = opts.modelConfig.fastMode
  }

  const parts: string[] = []
  if (branchContext) parts.push(`Branch: ${branchContext}`)
  if (filePath) parts.push(`File: ${filePath}`)
  if (diffText) parts.push(`Diff:\n\`\`\`diff\n${diffText}\n\`\`\``)
  if (generalComment) parts.push(`Feedback: ${generalComment}`)
  if (inlineComments.length > 0) {
    parts.push(`Inline comments:\n${formatDiffInlineComments(inlineComments)}`)
  }

  if (!ctx.dispatch.sendMessage(parts.join('\n\n'), undefined, newTabId)) {
    ctx.closeTab(newTabId)
    if (sourceTabId && ctx.tabs[sourceTabId]) ctx.selectTab(sourceTabId)
    return false
  }
  if (session) clearDiffFeedback(session)
  return true
}
