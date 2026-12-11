import type { MetricsSpan } from '@solus/contracts/observability-types'
import { formatCost, formatDayClock, formatDuration, formatTokens } from './format'
import { modelName, providerName } from './provider'
import { asStringOrNull } from './result-columns'
import type { TurnStep } from './turn-steps'
import { shellCommand } from './turn-verification'
import type { TraceView } from './waterfall'

export interface AttributeRow {
  key: string
  label: string
  value: string
  copyValue: string
  note?: string
  tone?: 'failure' | 'warning'
  mono?: boolean
  taskId?: string
}

export interface AttributeSection {
  label: string
  rows: AttributeRow[]
}

export interface TurnAttributeRows {
  outcome: AttributeRow[]
  identity: AttributeRow[]
  more: AttributeSection[]
  count: number
}

const STATUS_WORDS = new Map([
  ['ok', 'Finished'],
  ['error', 'Failed'],
  ['interrupted', 'Stopped'],
  ['unknown', 'Not recorded'],
])

const ABSENT = '—'

function statusWord(span: MetricsSpan): string {
  if (span.endedAt == null) return 'Running'
  return STATUS_WORDS.get(span.status) ?? span.status
}

function shortened(id: string): string {
  return id.length > 14 ? `${id.slice(0, 4)}…${id.slice(-4)}` : id
}

function fact(key: string, label: string, value: string | number | null | undefined, note?: string): AttributeRow {
  const printed = value == null || value === '' ? null : String(value)
  return { key, label, value: printed ?? ABSENT, copyValue: printed ?? '', note }
}

function yesNo(key: string, label: string, value: boolean | null | undefined): AttributeRow {
  return fact(key, label, value == null ? null : value ? 'Yes' : 'No')
}

function idRow(key: string, label: string, id: string | null | undefined): AttributeRow {
  return { key, label, value: id ? shortened(id) : ABSENT, copyValue: id ?? '', note: id ?? undefined, mono: true }
}

function measured(key: string, label: string, raw: number | null | undefined, print: (raw: number) => string, note?: string): AttributeRow {
  return { key, label, value: raw == null ? ABSENT : print(raw), copyValue: raw == null ? '' : String(raw), note }
}

function contextSize(tokens: number): string {
  return tokens >= 1_000_000 ? `${Number((tokens / 1_000_000).toFixed(1))}M` : `${Math.round(tokens / 1000)}k`
}

function statusRow(span: MetricsSpan): AttributeRow {
  return { key: 'status', label: 'Status', value: statusWord(span), copyValue: span.status, tone: span.status === 'error' ? 'failure' : undefined }
}

export function turnAttributeRows(root: MetricsSpan, view: TraceView): TurnAttributeRows {
  const { attrs } = root
  const denied = view.deniedPermissions.length
  const input = attrs.inputTokens ?? null
  const output = attrs.outputTokens ?? null
  const total = input == null && output == null ? null : (input ?? 0) + (output ?? 0)
  const outcome: AttributeRow[] = [
    statusRow(root),
    measured('duration_ms', 'Duration', root.durationMs, formatDuration),
    measured('cost_usd', 'Cost', attrs.costUsd, formatCost, attrs.costUsd == null ? 'The provider reports no cost for this turn.' : 'At API prices.'),
    measured('input_tokens', 'Input tokens', input, formatTokens),
    measured('output_tokens', 'Output tokens', output, formatTokens),
    measured('total_tokens', 'Total tokens', total, formatTokens),
    measured('cache_read_tokens', 'Cache read', attrs.cacheReadTokens, formatTokens),
    measured('cache_write_tokens', 'Cache write', attrs.cacheCreationTokens, formatTokens),
    measured('tool_call_count', 'Tool calls', view.toolCallCount, String),
    { ...measured('permission_denial_count', 'Permissions denied', denied, String), tone: denied > 0 ? 'warning' : undefined },
  ]
  const identity: AttributeRow[] = [
    { ...fact('model', 'Model', modelName(root.provider, root.model)), copyValue: root.model ?? '', note: root.model ?? undefined },
    { ...fact('requested_model', 'Requested model', modelName(root.provider, attrs.requestedModel)), copyValue: attrs.requestedModel ?? '', note: attrs.requestedModel },
    { ...fact('provider', 'Provider', providerName(root.provider) ?? root.provider), copyValue: root.provider ?? '' },
    measured('context_window', 'Context window', attrs.contextWindow, contextSize),
    fact('service', 'Service', root.service),
    fact('origin', 'Origin', root.origin),
    idRow('session_id', 'Session ID', root.sessionId),
    idRow('trace_id', 'Trace ID', root.traceId),
  ]
  const more: AttributeSection[] = [
    {
      label: 'Context',
      rows: [
        fact('project', 'Project', attrs.projectName),
        { ...fact('project_root', 'Project root', root.projectRoot, root.projectRoot ?? undefined), mono: true },
        fact('branch', 'Branch', attrs.branch),
        { ...fact('issue', 'Issue', attrs.taskTitle, attrs.taskTitle), taskId: attrs.taskTitle ? attrs.issueId : undefined },
        { ...idRow('issue_id', 'Issue ID', attrs.issueId), taskId: attrs.issueId },
        fact('automation', 'Automation', attrs.automationName, attrs.automationName),
        idRow('automation_id', 'Automation ID', attrs.automationId),
        fact('prompt_source', 'Prompt source', attrs.promptSource),
        fact('reasoning_effort', 'Reasoning effort', attrs.reasoningEffort),
        yesNo('is_resume', 'Resumed session', attrs.isResume),
        yesNo('has_thinking', 'Extended thinking', attrs.hasThinking),
        measured('prompt_chars', 'Prompt characters', attrs.promptChars, (raw) => raw.toLocaleString()),
        measured('system_prompt_chars', 'System prompt', attrs.systemPromptChars, (raw) => raw.toLocaleString(), 'Characters'),
        measured('response_chars', 'Reply characters', attrs.responseChars, (raw) => raw.toLocaleString()),
      ],
    },
    {
      label: 'Timing',
      rows: [
        measured('started_at', 'Started', root.startedAt, formatDayClock),
        measured('time_to_first_provider_event_ms', 'First event', attrs.timeToFirstProviderEventMs, formatDuration),
        measured('time_to_first_activity_ms', 'First activity', attrs.timeToFirstActivityMs, formatDuration),
        measured('time_to_first_text_ms', 'First text', attrs.timeToFirstTextMs, formatDuration),
        measured('time_to_last_provider_event_ms', 'Last event', attrs.timeToLastProviderEventMs, formatDuration),
        measured('time_to_provider_complete_ms', 'Provider complete', attrs.timeToProviderCompleteMs, formatDuration),
        measured('inter_turn_idle_ms', 'Idle before', attrs.interTurnIdleMs, formatDuration, 'Between the end of the previous turn and the start of this turn.'),
        measured('provider_wait_ms', 'Not recorded', view.providerWaitMs, formatDuration, 'Time that no recorded step covers.'),
      ],
    },
  ]
  return { outcome, identity, more, count: outcome.length + identity.length + more.reduce((sum, section) => sum + section.rows.length, 0) }
}

export function attributeRowsAsText(rows: AttributeRow[]): string {
  return rows.map((row) => `${row.key}\t${row.copyValue}`).join('\n')
}

function clockWithSeconds(epochMs: number): string {
  return new Date(epochMs).toLocaleTimeString(undefined, { hour: '2-digit', minute: '2-digit', second: '2-digit' })
}

export interface StepReading {
  title: string
  isCommand: boolean
  rows: AttributeRow[]
  command: string | null
  input: string | null
  error: string | null
  thoughts: string[]
}

function permissionWord(step: TurnStep): string | null {
  if (step.span.attrs.declined) return 'Denied'
  return step.kind === 'model' || step.kind === 'solus' || step.kind === 'user' ? null : 'Allowed'
}

function readableInput(input: string): string {
  if (!input.startsWith('{')) return input
  try {
    return JSON.stringify(JSON.parse(input), null, 2)
  } catch {
    return input
  }
}

export function stepReading(step: TurnStep): StepReading {
  const { span } = step
  const command = shellCommand(span)
  const rawInput = asStringOrNull(span.attrs.input)
  const exitCode = span.attrs.exitCode ?? null
  const permission = permissionWord(step)
  const rows: AttributeRow[] = [
    statusRow(span),
    ...(exitCode == null ? [] : [{ ...fact('exit_code', 'Exit code', exitCode), tone: exitCode === 0 ? undefined : ('failure' as const) }]),
    { ...fact('started_at', 'Started', clockWithSeconds(span.startedAt)), copyValue: String(span.startedAt) },
    measured('duration_ms', 'Duration', span.durationMs, formatDuration),
    ...(step.kind === 'model' ? [] : [fact('tool', 'Tool', span.name, span.name)]),
    { ...fact('model', 'Model', modelName(span.provider, span.model)), copyValue: span.model ?? '' },
    fact('service', 'Service', span.service),
    ...(step.kind === 'model' ? [] : [yesNo('is_subagent', 'Subagent', span.attrs.isSubagent ?? step.kind === 'subagent')]),
    ...(permission ? [{ ...fact('permission', 'Permission', permission), tone: permission === 'Denied' ? ('warning' as const) : undefined }] : []),
    idRow('span_id', 'Span ID', span.spanId),
    idRow('trace_id', 'Trace ID', span.traceId),
  ]
  return {
    title: command && step.name === step.title ? command : step.name,
    isCommand: command != null,
    rows,
    command,
    input: command || !rawInput ? null : readableInput(rawInput),
    error: asStringOrNull(span.attrs.error),
    thoughts: step.thoughts,
  }
}
