import { cutText } from '@solus/contracts/text-cut'
import { MODEL_PROFILES, REASONING_EFFORT_LABELS, modelLabelFor, type AgentId, type Message } from '@solus/contracts/types'
import type { DotMarkName } from '@solus/client-core/dot-marks'
import { liveToolStep } from './activity-summary'
import { subagentDotMark } from './agent-link'
import { intentInProgress } from './activity-phrase'
import { parseSubagentInput, subagentTitle } from '@solus/contracts/subagent-input'
import { z } from 'zod'


export type SubagentRowState = 'running' | 'done' | 'failed'

export interface SubagentRow {
  id: string
  name: string
  state: SubagentRowState
  liveMark: DotMarkName | null
  activity: string
  target: string
  provider: AgentId
  modelLabel: string
  effortLabel: string
  elapsedMs: number
}

export interface SubagentGroupSummary {
  total: number
  running: number
  failed: number
  done: number
  elapsedMs: number
  title: string
  chip: string
}

export interface SubagentModelFallback {
  model: string
  effort: string
}

export interface SubagentLiveStep {
  activity: string
  target: string
}

const reasoningEffortSchema = z.enum(['none', 'low', 'medium', 'high', 'xhigh', 'max', 'ultra', 'ultracode'])

export function subagentState(message: Message): SubagentRowState {
  if (message.toolStatus === 'running') return 'running'
  if (message.toolStatus === 'error') return 'failed'
  return 'done'
}

function lastRunningTool(subs: Message[]): Message | undefined {
  for (let i = subs.length - 1; i >= 0; i--) {
    if (subs[i].role === 'tool') return subs[i]
  }
  return undefined
}

export function subagentLiveStep(message: Message): SubagentLiveStep {
  const progress = message.backgroundTaskProgress
  const description = progress?.description?.trim() ?? ''
  if (description) return { activity: intentInProgress(description) ?? description, target: '' }

  const live = lastRunningTool(message.subMessages ?? [])
  const step = liveToolStep(live?.toolName || progress?.lastToolName || 'Tool', live?.toolInput)
  return { activity: step.label, target: step.target }
}

function resultSummary(message: Message, subs: Message[]): string {
  const text =
    message.report ||
    subs.findLast((m) => m.role === 'assistant' && m.content.trim())?.content ||
    ''
  const first = text
    .split('\n')
    .map((line) => line.trim())
    .find(Boolean)
  if (!first) return 'Done'
  return first.length > 120 ? `${cutText(first, 117)}…` : first
}

export function subagentRow(
  message: Message,
  now: number,
  fallback: SubagentModelFallback,
): SubagentRow {
  const subs = message.subMessages ?? []
  const state = subagentState(message)
  const taskProgress = state === 'running' ? message.backgroundTaskProgress : undefined
  const live = state === 'running' ? subagentLiveStep(message) : null

  return {
    id: message.id,
    name: subagentTitle(message.toolInput),
    state,
    liveMark: state === 'running' ? subagentDotMark(message) : null,
    activity: live ? live.activity : resultSummary(message, subs),
    target: live?.target ?? '',
    ...subagentIdentity(message, fallback),
    elapsedMs: Math.max(
      0,
      (state === 'running' ? now : (message.toolCompletedAt ?? message.timestamp)) - message.timestamp,
      taskProgress?.durationMs ?? message.backgroundTaskProgress?.durationMs ?? 0,
    ),
  }
}

function subagentBackend(subagentType: string | undefined): AgentId | '' {
  if (subagentType === 'codex') return 'codex'
  if (subagentType === 'claude') return 'claude-code'
  return subagentType === 'antigravity' ? 'antigravity' : ''
}

export function subagentIdentity(
  message: Message,
  fallback: SubagentModelFallback,
): { provider: AgentId; modelLabel: string; effortLabel: string } {
  const [model = '', effortLabel = ''] = subagentModelMeta(message, fallback)
  const provider: AgentId = subagentBackend(message.subagentType)
    || (model in (MODEL_PROFILES.codex ?? {}) ? 'codex' : 'claude-code')
  return { provider, modelLabel: modelLabelFor(provider, model) ?? '', effortLabel }
}

export function subagentModelMeta(message: Message, fallback: SubagentModelFallback): string[] {
  const parsed = parseSubagentInput(message.toolInput)
  const backend = subagentBackend(message.subagentType)
  const defaultModel = backend
    ? (Object.entries(MODEL_PROFILES[backend] ?? {}).find(([, profile]) => profile.isDefault)?.[0] ?? '')
    : ''

  const model = (parsed.model || defaultModel || fallback.model).trim()
  const effort = (parsed.reasoning_effort || (backend ? 'high' : fallback.effort) || '').trim()
  const parsedEffort = reasoningEffortSchema.safeParse(effort)
  const effortLabel = parsedEffort.success ? REASONING_EFFORT_LABELS[parsedEffort.data] : effort

  return [model, effortLabel].filter(Boolean)
}

export function subagentGroupSummary(
  messages: Message[],
  rows: SubagentRow[],
  now: number,
): SubagentGroupSummary {
  let running = 0
  let failed = 0
  let startedAt = Infinity
  let settledAt = -Infinity

  for (const row of rows) {
    if (row.state === 'running') running++
    else if (row.state === 'failed') failed++
  }
  for (const message of messages) {
    startedAt = Math.min(startedAt, message.timestamp)
    settledAt = Math.max(settledAt, message.toolCompletedAt ?? message.timestamp)
  }

  const done = messages.length - running - failed
  const chip =
    running > 0
      ? `${running} running`
      : failed > 0
        ? `${done} done · ${failed} failed`
        : `${messages.length} done`

  return {
    total: messages.length,
    running,
    failed,
    done,
    elapsedMs: Math.max(0, (running > 0 ? now : settledAt) - startedAt),
    title: `${messages.length} subagent${messages.length === 1 ? '' : 's'}`,
    chip,
  }
}
