import { isPermissionModeAbove } from '@solus/contracts/policy'
import { SDK_TO_UI_PERMISSION_MODE } from './claude-event-normalizer'
import { createLogger } from '../../../logger'
import { z } from 'zod'
import type { CanUseTool, ElicitationResult, OnElicitation, PermissionResult, PermissionUpdate } from '@anthropic-ai/claude-agent-sdk'
import type { NormalizedEvent, PermissionMode, PermissionOption, PermissionToolInput } from '@solus/contracts/types'
import { mcpElicitResult, mcpElicitationResponse, normalizeMcpElicitationRequest } from '../codex/codex-permissions'
import type { SessionFolderGate } from '../session-folder-gate'
import { isUnclearRemovalCheck } from './removal-check'

const log = createLogger('Permissions', 'permissions.ts')

const SENSITIVE_FIELD_RE = /token|password|secret|key|auth|credential|api.?key/i

const permissionToolInputSchema = z.object({
  command: z.json().optional(),
  cwd: z.json().optional(),
  description: z.json().optional(),
  plan: z.json().optional(),
  planFilePath: z.json().optional(),
  url: z.json().optional(),
  old_string: z.json().optional(),
  new_string: z.json().optional(),
  changes: z.json().optional(),
})

export function maskSensitiveFields(input: PermissionToolInput): PermissionToolInput {
  const parsed = permissionToolInputSchema.safeParse(input)
  if (!parsed.success) return {}

  const maskedJson = JSON.stringify(parsed.data, (key, value) =>
    SENSITIVE_FIELD_RE.test(key) ? '***' : value)
  const masked = permissionToolInputSchema.safeParse(JSON.parse(maskedJson))
  return masked.success ? masked.data : {}
}

export function sessionPermissionUpdates(toolName: string, suggestions: PermissionUpdate[] | undefined, ceiling: PermissionMode | null = null): PermissionUpdate[] | null {
  const allowed = suggestions?.filter((update) => !(update.type === 'setMode' && isPermissionModeAbove(uiModeOf(update.mode), ceiling)))
  if (allowed?.length) return allowed.map((update) => ({ ...update, destination: 'session' }))
  if (toolName === 'Bash') return null
  return [{ type: 'addRules', rules: [{ toolName }], behavior: 'allow', destination: 'session' }]
}

function uiModeOf(sdkMode: string): PermissionMode {
  return Object.entries(SDK_TO_UI_PERMISSION_MODE).find(([mode]) => mode === sdkMode)?.[1] ?? 'full-access'
}

const READ_TOOLS = new Set(['Read', 'Glob', 'Grep', 'LS', 'NotebookRead'])
const EDIT_TOOLS = new Set(['Edit', 'Write', 'MultiEdit', 'NotebookEdit'])

export function isUnaskedInSessionFolder(toolName: string, mode: PermissionMode | undefined): boolean {
  if (READ_TOOLS.has(toolName) || mode === 'auto' || mode === 'full-access') return true
  return mode === 'accept-edits' && EDIT_TOOLS.has(toolName)
}

const ALLOW_ONCE: PermissionOption = { id: 'allow', label: 'Allow Once', kind: 'allow' }
const ALLOW_SESSION: PermissionOption = { id: 'allow-session', label: 'Allow for Session', kind: 'allow' }
const DENY: PermissionOption = { id: 'deny', label: 'Deny', kind: 'deny' }

interface PendingElicitation {
  resolve: (result: ElicitationResult) => void
  params: Parameters<typeof mcpElicitationResponse>[0]
  sessionId: string | null
}

interface PendingPermission {
  resolve: (result: PermissionResult) => void
  input: Record<string, unknown>
  toolName: string
  sessionId: string | null
  sessionUpdates: PermissionUpdate[] | null
  blocked?: BlockedPath
}

interface BlockedPath {
  sessionId: string
  path: string
}

function blockedPathOf(solusSessionId: string | undefined, options: Parameters<CanUseTool>[2]): BlockedPath | undefined {
  if (!solusSessionId || !options.blockedPath || options.matchedAskRule) return undefined
  return { sessionId: solusSessionId, path: options.blockedPath }
}

export interface RunAccess {
  readonly mode: PermissionMode
  readonly folders: readonly string[]
}

export class PermissionManager {
  private pendingPermissions = new Map<string, PendingPermission>()
  private pendingQuestions = new Map<string, { resolve: (result: PermissionResult) => void; input: any; sessionId: string | null }>()
  private pendingElicitations = new Map<string, PendingElicitation>()
  private currentSessionId: string | null = null
  public onPermissionEvent: ((sessionId: string | null, event: NormalizedEvent) => void) | null = null
  public folders: SessionFolderGate | null = null

  setCurrentSessionId(sessionId: string): void {
    this.currentSessionId = sessionId
    log.debug('current_session_id_set', { sessionId })
  }

  createCanUseTool(sessionRef: { current: string | null }, unattended = false, ceiling: PermissionMode | null = null, solusSessionId?: string, runAccess?: () => RunAccess, subagentName?: (agentId: string) => string | undefined): CanUseTool {
    return async (toolName, input: any, options) => {
      const sessionId = sessionRef.current
      if (
        unattended &&
        (toolName === 'AskUserQuestion' ||
          toolName === 'ExitPlanMode' ||
          toolName === 'EnterPlanMode')
      ) {
        return {
          behavior: 'deny',
          message: 'This background run is unattended. Continue with the supplied scope and your best judgment.',
        }
      }

      if (toolName === 'ExitPlanMode') {
        const questionId = `perm-${crypto.randomUUID()}`
        const planContent = z.string().catch('').parse(input?.plan)
        if (planContent.trim()) {
          const planEvent: NormalizedEvent = {
            type: 'plan',
            planContent,
            planFilePath: input?.planFilePath || '',
            questionId,
            planToolUseId: options.toolUseID,
            options: [
              { id: 'allow', label: 'Yes', kind: 'allow' },
              { id: 'deny', label: 'No', kind: 'deny' },
            ],
          }
          log.info('exit_plan_mode_plan_review', { questionId })
          this.onPermissionEvent?.(sessionId, planEvent)
        } else {
          log.info('exit_plan_mode_empty_plan', { questionId })
          this.onPermissionEvent?.(sessionId, {
            type: 'permission_request',
            questionId,
            toolName,
            toolUseId: options.toolUseID,
            toolDescription: input?.description,
            toolInput: input ? maskSensitiveFields(input) : undefined,
            options: [ALLOW_ONCE, DENY],
          })
        }
        return new Promise((resolve) => {
          this.pendingPermissions.set(questionId, { resolve, input, toolName, sessionId, sessionUpdates: null })
        })
      }

      if (toolName === 'AskUserQuestion') {
        const questionId = `question-${crypto.randomUUID()}`
        const questionEvent: NormalizedEvent = {
          type: 'question_request',
          questionId,
          questions: (input?.questions ?? []).map((q: any) => ({
            question: q.question,
            header: q.header,
            options: (q.options ?? []).map((o: any) => ({ label: o.label, description: o.description, preview: o.preview })),
            multiSelect: q.multiSelect ?? false,
          })),
        }
        log.info('question_request', { questionId, questionCount: questionEvent.questions.length })
        const effectiveSessionId = sessionId ?? this.currentSessionId
        this.onPermissionEvent?.(effectiveSessionId, questionEvent)
        return new Promise((resolve) => {
          this.pendingQuestions.set(questionId, { resolve, input, sessionId: effectiveSessionId })
        })
      }

      const access = runAccess?.()
      if (access?.mode === 'full-access' && isUnclearRemovalCheck(toolName, input, options, access.folders)) {
        log.info('permission_removal_check_skipped', { sessionId, toolName, toolUseId: options.toolUseID, reason: options.decisionReason })
        return { behavior: 'allow', updatedInput: input }
      }

      const blocked = blockedPathOf(solusSessionId, options)
      const folder = blocked ? await this.sessionFolderFor(toolName, blocked) : null
      if (folder) {
        return { behavior: 'allow', updatedInput: input, updatedPermissions: [{ type: 'addDirectories', directories: [folder], destination: 'session' }] }
      }

      const questionId = `perm-${crypto.randomUUID()}`
      const sessionUpdates = sessionPermissionUpdates(toolName, options.suggestions, ceiling)
      const subagent = options.agentID ? subagentName?.(options.agentID) ?? 'Sub-agent' : undefined
      log.info('permission_prompt_shown', { questionId, toolName, ...(options.agentID && { agentId: options.agentID }) })
      this.onPermissionEvent?.(sessionId, {
        type: 'permission_request',
        questionId,
        toolName,
        toolUseId: options.toolUseID,
        toolDescription: input?.description ?? options.title,
        toolInput: input ? maskSensitiveFields(input) : undefined,
        options: sessionUpdates ? [ALLOW_ONCE, ALLOW_SESSION, DENY] : [ALLOW_ONCE, DENY],
        // The composer talks to the parent, so a sub-agent's request takes no typed feedback.
        ...(subagent ? { subagent } : { supportsFeedback: true }),
      })

      return new Promise((resolve) => {
        this.pendingPermissions.set(questionId, { resolve, input, toolName, sessionId, sessionUpdates, blocked })
        if (!subagent) return
        // Claude withdraws a sub-agent's request when the agent stops, which may be long after any turn ended.
        const withdraw = () => {
          if (!this.pendingPermissions.delete(questionId)) return
          log.info('permission_withdrawn', { questionId, toolName, agentId: options.agentID })
          resolve({ behavior: 'deny', message: 'Request withdrawn' })
          this.onPermissionEvent?.(sessionId, { type: 'permission_resolved', questionId })
        }
        if (options.signal.aborted) withdraw()
        else options.signal.addEventListener('abort', withdraw, { once: true })
      })
    }
  }

  private async sessionFolderFor(toolName: string, blocked: BlockedPath): Promise<string | null> {
    if (!this.folders) return null
    const mode = this.folders.modeOf(blocked.sessionId)
    const granted = this.folders.grantedFolderOf(blocked.sessionId, blocked.path)
    let folder: string | null = null
    if (granted) folder = isUnaskedInSessionFolder(toolName, mode) ? granted : null
    else if (mode === 'auto') folder = await this.folders.attachUnasked(blocked.sessionId, blocked.path)
    if (folder) log.info('permission_session_folder_allowed', { sessionId: blocked.sessionId, toolName, folder })
    return folder
  }

  createOnElicitation(sessionRef: { current: string | null }, unattended = false): OnElicitation {
    return async (request, { signal }) => {
      if (unattended) return { action: 'decline' }
      const params = { ...request, mode: request.mode ?? 'form' }
      const normalized = normalizeMcpElicitationRequest(params)
      if (!normalized) return { action: 'decline' }
      const questionId = `elicitation-${crypto.randomUUID()}`
      const sessionId = sessionRef.current ?? this.currentSessionId
      log.info('mcp_elicitation_request', { questionId, kind: normalized.request.kind, serverName: request.serverName })
      return new Promise((resolve) => {
        if (signal.aborted) { resolve({ action: 'cancel' }); return }
        this.pendingElicitations.set(questionId, { resolve, params, sessionId })
        signal.addEventListener('abort', () => {
          if (!this.pendingElicitations.delete(questionId)) return
          resolve({ action: 'cancel' })
          this.onPermissionEvent?.(sessionId, { type: 'permission_resolved', questionId })
        }, { once: true })
        this.onPermissionEvent?.(sessionId, { type: 'question_request', questionId, questions: normalized.questions, ...normalized.request })
      })
    }
  }

  getPendingInfo(questionId: string): { toolName: string; sessionId: string | null } | undefined {
    const p = this.pendingPermissions.get(questionId)
    return p ? { toolName: p.toolName, sessionId: p.sessionId } : undefined
  }

  respondToPermission(questionId: string, decision: string, updatedPlan?: string, feedback?: string): boolean {
    const pending = this.pendingPermissions.get(questionId)
    if (!pending) {
      log.info('permission_response_no_pending', { questionId })
      return false
    }

    this.pendingPermissions.delete(questionId)

    if (decision !== 'allow' && decision !== 'allow-session') {
      log.info('permission_denied', { toolName: pending.toolName, decision, hasFeedback: !!feedback?.trim() })
      pending.resolve({ behavior: 'deny', message: feedback?.trim() || 'User denied this action' })
      return true
    }

    log.info('permission_allowed', { toolName: pending.toolName, decision })
    const updatedInput =
      updatedPlan && pending.toolName === 'ExitPlanMode'
        ? { ...pending.input, plan: updatedPlan }
        : pending.input
    const updatedPermissions = decision === 'allow-session' ? pending.sessionUpdates : null
    if (decision === 'allow-session' && pending.blocked) this.folders?.attachAllowed(pending.blocked.sessionId, [pending.blocked.path])
    pending.resolve(updatedPermissions
      ? { behavior: 'allow', updatedInput, updatedPermissions }
      : { behavior: 'allow', updatedInput })
    return true
  }

  respondToQuestion(questionId: string, answers: Record<string, string>): boolean {
    const elicitation = this.pendingElicitations.get(questionId)
    if (elicitation) {
      this.pendingElicitations.delete(questionId)
      elicitation.resolve(mcpElicitResult(mcpElicitationResponse(elicitation.params, answers)))
      return true
    }
    const pending = this.pendingQuestions.get(questionId)
    if (!pending) {
      log.info('question_response_no_pending', { questionId })
      return false
    }
    this.pendingQuestions.delete(questionId)
    pending.resolve({
      behavior: 'allow',
      updatedInput: { questions: pending.input?.questions ?? [], answers },
    })
    return true
  }

  clearPendingForSession(sessionId: string): void {
    for (const [id, pending] of this.pendingPermissions) {
      const pendingSession = pending.sessionId ?? this.currentSessionId
      if (pendingSession !== sessionId) continue
      pending.resolve({ behavior: 'deny', message: 'Run cancelled' })
      this.pendingPermissions.delete(id)
    }
    for (const [id, pending] of this.pendingQuestions) {
      const pendingSession = pending.sessionId ?? this.currentSessionId
      if (pendingSession !== sessionId) continue
      pending.resolve({ behavior: 'deny', message: 'Run cancelled' })
      this.pendingQuestions.delete(id)
    }
    for (const [id, pending] of this.pendingElicitations) {
      const pendingSession = pending.sessionId ?? this.currentSessionId
      if (pendingSession !== sessionId) continue
      pending.resolve({ action: 'cancel' })
      this.pendingElicitations.delete(id)
    }
  }
}
