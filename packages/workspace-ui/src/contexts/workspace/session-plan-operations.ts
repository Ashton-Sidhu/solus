import type { AcceptPlanResult, AgentId, Plan, PlanDescriptor, PermissionMode, PermissionOption, PlanReference, ReasoningEffort, Session, SessionMeta, WorkReference } from '@solus/contracts/types'
import { MODEL_PROFILES, planKey, encodePathAsFolder, REQUEST_NOT_ANSWERABLE_CODE } from '@solus/contracts/types'
import { rpcErrorCode } from '@solus/client-core/rpc-error'
import { findOpenTabForSession } from '../../lib/sessionUtils'
import { formatInlineComments } from './session.utils'
import { track } from '../../lib/analytics'
import type { WorkspaceContext } from './workspace.context.svelte'
import { SessionUnavailableError } from './session-errors'
import { checkoutGit, chooseStart, runDirectoryName, runHost } from './run-location'
import { HostPolicies, type WorkPolicy } from '@solus/contracts/host-policies'

// ─── Active plan waiting state ───

/**
 * The viewer is global, so approve/reject must act on the session that owns the
 * plan (via plan.sessionId), not whichever tab is active. Falls back to the
 * active tab for the preview-resume path, which just created/selected it.
 */
function resolvePlanTabId(ctx: WorkspaceContext, plan: Plan): string {
  return findOpenTabForSession(plan.sessionId, ctx.tabs, ctx.sessions.byId, ctx.tabOrder) ?? ctx.activeTabId
}

export function clearPlanWaiting(ctx: WorkspaceContext, sessionId: string): void {
  const planId = ctx.router.params('plan')?.planId
  if (!planId) return
  const plan = ctx.planStore.plans[planId]
  if (plan?.sessionId === sessionId && plan.status !== 'pending') {
    ctx.router.close('plan')
  }
}

export async function openPlanModal(ctx: WorkspaceContext, planId: string, ref?: {
  sessionId?: string
  planToolUseId?: string
  status?: Plan['status']
}): Promise<void> {
  let targetPlanId = planId || (ref?.sessionId && ref.planToolUseId ? planKey(ref.sessionId, ref.planToolUseId) : '')
  if (!targetPlanId) return

  const reveal = (id: string) => ctx.openPlan(id)

  const plan = ctx.planStore.plans[targetPlanId]
  if (plan?.content?.trim()) {
    reveal(targetPlanId)
    await ctx.planStore.hydrateAnnotations(targetPlanId)
    return
  }

  const referencedSessionId = ref?.sessionId ?? targetPlanId.split('__')[0]
  const referencedPlanToolUseId = ref?.planToolUseId ?? targetPlanId.split('__').slice(1).join('__')
  const descriptor = ctx.planStore.cachedDescriptors.find((candidate) =>
    candidate.sessionId === referencedSessionId
      && (candidate.planToolUseId === referencedPlanToolUseId
        || candidate.revisions.some((revision) => revision.planToolUseId === referencedPlanToolUseId)),
  )
  const sessionId = plan?.sessionId ?? descriptor?.sessionId ?? referencedSessionId
  const planToolUseId = plan?.planToolUseId ?? referencedPlanToolUseId
  const cwd = plan?.cwd ?? descriptor?.cwd ?? runDirectoryName(ctx.activeSession?.run ?? ctx.defaultRunConfig)
  const projectPath = plan?.projectPath ?? descriptor?.projectPath ?? encodePathAsFolder(cwd)
  if (!sessionId || !planToolUseId || !cwd) return

  // Reveal on the id the read will resolve to, so the click lands on the plan
  // surface's skeleton instead of on nothing while the body comes off disk.
  targetPlanId = planKey(sessionId, planToolUseId)
  reveal(targetPlanId)

  try {
    await ctx.planStore.loadFromDisk({
      serverId: ctx.planStore.hostFor?.(targetPlanId) ?? descriptor?.serverId ?? runHost(ctx.activeSession?.run),
      sessionId,
      planToolUseId,
      projectPath,
      cwd,
      status: ref?.status,
      ctx: ctx.ctx,
      provider: descriptor?.provider ?? ctx.activeSession?.run.provider,
    })
  } catch {}

  // Nothing on disk: retract the surface rather than leave it loading forever
  // — unless the user has already moved it on to something else.
  if (!ctx.planStore.plans[targetPlanId]?.content?.trim() && ctx.router.params('plan')?.planId === targetPlanId) {
    ctx.router.close('plan')
  }
}

export function closePlanModal(ctx: WorkspaceContext): void {
  ctx.router.close('plan')
}

/** `sent` marks a prompt the person sent: the view glides to the end. Its
 *  `firstMessageId` names the first message of a session, which the view
 *  moves to its top with room for the reply below it. */
export function requestConversationScrollToBottom(tabId: string, sent?: { firstMessageId?: string }): void {
  window.dispatchEvent(new CustomEvent('solus:scroll-conversation-bottom', { detail: { tabId, sent } }))
}

// ─── Plan approval / rejection ───

/** How an approved plan runs: asking at each step, or in the default mode from
 *  Settings — full access when that default is itself plan. */
export type PlanApprovalMode = 'supervised' | 'default'

/** The work's policy lowers both choices to its ceiling, and a locked default replaces the person's (plans/030 §7). */
export function implementationMode(mode: PlanApprovalMode, defaultMode: PermissionMode | undefined, policy: WorkPolicy): PermissionMode {
  if (mode === 'supervised') return policy.clampMode('supervised')
  const effectiveDefault = policy.defaultMode(defaultMode ?? 'full-access')
  return policy.clampMode(effectiveDefault === 'plan' ? 'full-access' : effectiveDefault)
}

export interface ApprovePlanOptions {
  /** Pass provider + modelId together, and only when they differ from the
   *  session's current choice — the pair triggers a provider/model switch. */
  provider?: AgentId
  modelId?: string
  reasoningEffort?: ReasoningEffort
  generalComment?: string
  useWorktree?: boolean
  /** Defaults to true to preserve the existing approval behavior. */
  startNewSession?: boolean
  /** Extra references from the approval note's editor. */
  planRefs?: PlanReference[]
  workRefs?: WorkReference[]
}

/** No rule: what a caller gets that cannot read a host's policy. */
const NO_POLICY = HostPolicies.none.forWork(null)

export async function approvePlanWithModel(
  ctx: WorkspaceContext,
  planId: string,
  mode: PlanApprovalMode,
  opts: ApprovePlanOptions = {},
  /** The policy of the session's work; the workspace reads it from the session's host. */
  policyFor: (session: Session) => WorkPolicy = () => NO_POLICY,
): Promise<void> {
  const wasPreview = !!ctx.planStore.previewDescriptor
  if (wasPreview && !await resumeFromPreview(ctx)) return

  const plan = ctx.planStore.plans[planId]
  if (!plan) return

  const tabId = resolvePlanTabId(ctx, plan)
  const session = ctx.sessionFor(tabId)
  const tab = ctx.tabs[tabId]
  if (!session || !tab) return

  ctx.planStore.setStatus(planId, 'accepted')
  clearPlanWaiting(ctx, plan.sessionId)

  const isActive = session.status === 'running' || session.status === 'connecting'
    || session.status === 'awaiting_plan' || session.status === 'awaiting_input'
  const hasThread = !!session.agentSessionId || !!session.handoffPending
  // A session with a thread compares with the provider that owns it, not with
  // an open pick in its composer (plans/021).
  const currentProvider = hasThread ? session.threadProvider ?? session.run.provider : session.run.provider
  const providerChanged = !!opts.provider && opts.provider !== currentProvider
  // A session with no provider thread has nothing to hand over: its agent
  // changes here, and the host only records the decision.
  if (providerChanged && !hasThread) ctx.config.switchActiveAgent(opts.provider!, tabId)
  const handsOver = providerChanged && hasThread
  // A cross-provider handoff already detaches the old provider session and
  // preserves it as lineage for the next run. Resetting here would erase that
  // pending handoff. Same-provider model changes still require a fresh session.
  const startNewSession = !providerChanged
    && (opts.startNewSession !== false || !!(opts.provider && opts.modelId))

  // The host stops the planning run, hands over or starts the fresh agent
  // session, and records the decision; its activity row draws the divider.
  let accepted: AcceptPlanResult
  try {
    accepted = await ctx.apiFor(tabId).acceptPlan(ctx.ctxFor(tabId), {
      planId,
      provider: handsOver ? opts.provider : undefined,
      startNewSession,
    })
  } catch (error) {
    // The handoff failed and left the original provider in place. Do not
    // accidentally submit the approved work to that provider.
    ctx.config.handoffFailed(error instanceof Error ? error.message : String(error))
    ctx.planStore.setStatus(planId, 'pending')
    return
  }
  // The planning run ends because the work is moving to the implementation
  // session, not because the reader stopped it, so no stop notice is written.
  if (isActive) ctx.controls.interruptTabSession(tabId, { notice: false })
  if (accepted.handoff) ctx.config.adoptHandoff(session, opts.provider!, accepted.handoff, tabId)
  if (startNewSession) {
    session.agentSessionId = null
    session.threadProvider = null
  }

  if (opts.provider && opts.modelId) {
    if (!providerChanged) {
      session.run.provider = opts.provider
      ctx.config.followActiveSessionAgent(opts.provider)
    }
    const profile = MODEL_PROFILES[opts.provider]?.[opts.modelId]
    session.run.modelConfig = { modelId: opts.modelId, reasoningEffort: opts.reasoningEffort ?? profile?.defaultReasoningEffort ?? 'high', contextWindow: profile?.defaultContextWindow ?? null, fastMode: false }
    session.sessionModel = null
  } else if (opts.reasoningEffort) {
    session.run.modelConfig.reasoningEffort = opts.reasoningEffort
  }
  session.run.permissionMode = implementationMode(mode, ctx.settings.defaultPermissionMode, policyFor(session))

  if (wasPreview && opts.useWorktree && !checkoutGit(session.run)) {
    await ctx.environment.refreshEnvironment(ctx, { sourceId: tabId, cwd: plan.cwd })
  }

  if (opts.useWorktree !== undefined) {
    session.run.location = chooseStart(session.run.location, opts.useWorktree ? { kind: 'new-worktree' } : { kind: 'checkout' })
  }

  const params = new URLSearchParams({
    planId,
    sessionId: plan.sessionId,
    planToolUseId: plan.planToolUseId,
    status: 'accepted',
  })
  const safeTitle = plan.title.replaceAll('[', '\\[').replaceAll(']', '\\]')
  const planLink = `[${safeTitle}](plan://ref?${params})`

  let message = `Implement this plan: ${planLink}`
  const hasInline = plan.comments.length > 0
  if (opts.generalComment || hasInline) {
    const parts: string[] = []
    if (opts.generalComment) parts.push(opts.generalComment)
    if (hasInline) parts.push(`Inline comments:\n${formatInlineComments(plan.comments)}`)
    message += `\n\nNotes:\n${parts.join('\n\n')}`
  }

  const prompt = ctx.sessionFor(tab.id)?.prompt
  if (!prompt) return
  prompt.planRefs = [
    { planId, sessionId: plan.sessionId, planToolUseId: plan.planToolUseId, title: plan.title, status: 'accepted' },
    ...(opts.planRefs ?? []).filter((r) => r.planId !== planId),
  ]
  prompt.workRefs = opts.workRefs ? [...opts.workRefs] : []
  ctx.dispatch.sendMessage(message)
  track('plan_approved', { mode })
  requestConversationScrollToBottom(tabId)
}

export async function rejectPlan(ctx: WorkspaceContext, planId: string, comment?: string): Promise<void> {
  if (ctx.planStore.previewDescriptor && !await resumeFromPreview(ctx)) return
  const plan = ctx.planStore.plans[planId]
  if (!plan) return
  const tabId = resolvePlanTabId(ctx, plan)
  const session = ctx.sessionFor(tabId)
  // A run holding a plan up for review reports `awaiting_plan`, never 'running' —
  // gating on 'running' alone sent every revise down the abort path, which kills
  // the turn, prints "Stopped by you", and folds the whole planning turn away.
  // Answering the permission with its deny option leaves the run alive, so the
  // revise note steers into the same turn with all of its context.
  const sessionIsLive = !!plan.questionId && !!plan.options?.length
    && (session?.status === 'running' || session?.status === 'awaiting_plan' || session?.status === 'awaiting_input')

  if (sessionIsLive) {
    const denyOption = plan.options!.find((o: PermissionOption) => o.kind === 'deny') ?? plan.options![plan.options!.length - 1]
    // Awaited so the deny lands before the note, otherwise the note can steer
    // into a turn that is still blocked on the unanswered plan permission.
    const ipc = ctx.ctxFor(tabId)
    // A plan whose run already ended is not held any more; the revise note still goes.
    await ctx.apiFor(tabId).respondPermission(ipc, ipc.session.sessionId, plan.questionId!, denyOption.id).catch((error) => {
      if (!(error instanceof Error) || rpcErrorCode(error) !== REQUEST_NOT_ANSWERABLE_CODE) throw error
    })
  } else {
    // Only a run that was actually cancelled was stopped. Revising a plan whose
    // run has already exited cancels nothing, so it must not claim otherwise.
    const cancelled = await ctx.apiFor(tabId).stopSession(ctx.ctxFor(tabId).session.sessionId)
    ctx.controls.interruptTabSession(tabId, { notice: cancelled })
  }

  ctx.planStore.setStatus(planId, 'rejected')
  track('plan_rejected', { has_comment: !!comment || plan.comments.length > 0 })
  clearPlanWaiting(ctx, plan.sessionId)

  const inlineComments = plan.comments
  if (comment || inlineComments.length > 0) {
    ctx.setPermissionMode('plan', tabId)
    const parts: string[] = []
    if (comment) parts.push(comment)
    if (inlineComments.length > 0) parts.push(`Inline comments:\n${formatInlineComments(inlineComments)}`)
    ctx.dispatch.sendMessage(`Please revise the plan with these comments:\n\n${parts.join('\n\n')}`, undefined, tabId)
  }

  requestConversationScrollToBottom(tabId)
}

// ─── Plan navigation ───

async function loadOrFindTab(ctx: WorkspaceContext, sessionId: string, cwd: string, projectPath: string, provider?: AgentId, title?: string, serverId?: string): Promise<string | null> {
  const existing = findOpenTabForSession(sessionId, ctx.tabs, ctx.sessions.byId, ctx.tabOrder, provider, serverId)
  if (existing) {
    ctx.selectTab(existing)
    return existing
  }
  const meta: SessionMeta = {
    sessionId,
    provider: provider ?? ctx.settings.activeAgent,
    cwd,
    projectPath,
    serverId,
    slug: title ?? null,
    firstMessage: null,
    lastTimestamp: '',
    size: 0,
  }
  try {
    return await ctx.opening.resumeSession(meta)
  } catch (error) {
    if (!(error instanceof SessionUnavailableError)) throw error
    ctx.notifySessionUnavailable(provider)
    return null
  }
}

/** Pull one descriptor's plan into the store. Readers that only need the plan
 *  itself — the Workspace peek — call this; opening a plan goes through
 *  `loadDescriptorPlan`, which also warms the sibling revisions. */
export async function loadPlanContent(ctx: WorkspaceContext, d: PlanDescriptor): Promise<string> {
  return await ctx.planStore.loadFromDisk({
    serverId: d.serverId,
    sessionId: d.sessionId,
    planToolUseId: d.planToolUseId,
    projectPath: d.projectPath,
    cwd: d.cwd,
    timestamp: d.timestamp,
    filePath: d.planFilePath,
    title: d.title,
    status: d.status,
    bookmarked: d.bookmarked,
    bookmarkedAt: d.bookmarkedAt,
    ctx: ctx.ctx,
    provider: d.provider,
  })
}

async function loadDescriptorPlan(ctx: WorkspaceContext, d: PlanDescriptor): Promise<string> {
  const id = await loadPlanContent(ctx, d)

  // Load sibling revisions in the background so the revision dropdown works.
  for (const rev of d.revisions) {
    const revId = planKey(d.sessionId, rev.planToolUseId)
    if (ctx.planStore.plans[revId]) continue
    void ctx.planStore.loadFromDisk({
      serverId: d.serverId,
      sessionId: d.sessionId,
      planToolUseId: rev.planToolUseId,
      projectPath: d.projectPath,
      cwd: d.cwd,
      timestamp: rev.timestamp,
      filePath: rev.planFilePath,
      title: rev.title,
      status: rev.status,
      ctx: ctx.ctx,
      provider: d.provider,
    })
  }

  return id
}

export async function openPlanFromDescriptor(ctx: WorkspaceContext, d: PlanDescriptor): Promise<void> {
  const planId = planKey(d.sessionId, d.planToolUseId)
  const existing = findOpenTabForSession(d.sessionId, ctx.tabs, ctx.sessions.byId, ctx.tabOrder, d.provider, d.serverId)
  if (existing) {
    ctx.router.close('folio')
    ctx.selectTab(existing)
    ctx.openPlan(planId)
    await loadDescriptorPlan(ctx, d)
    // Reveal (already done) plus annotation hydration, and the retract if the
    // descriptor pointed at a plan that is no longer on disk.
    openPlanModal(ctx, planId)
    return
  }

  // The gallery card gives way to the plan surface's skeleton straight away —
  // the descriptor already names the plan, only its body has to come off disk.
  ctx.router.close('folio')
  ctx.planStore.previewDescriptor = d
  ctx.openPlan(planId)

  await loadDescriptorPlan(ctx, d)

  if (ctx.router.params('plan')?.planId !== planId) return
  if (ctx.planStore.plans[planId]?.content?.trim()) ctx.planStore.openPreview(planId)
  else closePlanPreview(ctx)
}

export async function resumeFromPreview(ctx: WorkspaceContext): Promise<boolean> {
  const d = ctx.planStore.previewDescriptor
  if (!d) return true
  if (d.sessionAvailable === false) {
    ctx.notifySessionUnavailable(d.provider)
    return false
  }
  const tabId = await loadOrFindTab(ctx, d.sessionId, d.cwd, d.projectPath, d.provider, d.title, d.serverId)
  if (!tabId) return false
  ctx.planStore.dismissPreview()
  return true
}

export function closePlanPreview(ctx: WorkspaceContext): void {
  ctx.planStore.dismissPreview()
  ctx.openFolio()
}

export async function resumeSessionFromDescriptor(ctx: WorkspaceContext, d: PlanDescriptor): Promise<void> {
  await loadDescriptorPlan(ctx, d)
  if (d.sessionAvailable === false) {
    ctx.notifySessionUnavailable(d.provider)
    return
  }
  const tabId = await loadOrFindTab(ctx, d.sessionId, d.cwd, d.projectPath, d.provider, d.title, d.serverId)
  if (!tabId) return
  ctx.planStore.dismissPreview()
  ctx.router.close('folio')
  closePlanModal(ctx)
  setTimeout(() => requestConversationScrollToBottom(tabId), 50)
}
