import { constants } from 'node:fs'
import { open } from 'node:fs/promises'
import { setTimeout as delay } from 'node:timers/promises'
import { z } from 'zod'
import type { NormalizedEvent } from '@solus/contracts/types'
import type { AcpToolCall } from './acp-protocol'
import { boundToolOutput, presentAcpTool, type AcpTurnNormalizer } from './acp-turn-normalizer'
import { AntigravityChildRecords, type AntigravityChildLaunch, type AntigravityChildState } from './antigravity-child-work'
import { antigravityLaunchCardInput, withExecutedModel } from './antigravity-subagents'
import { managedPath } from './antigravity-turn-outcome'

const idPattern = /^[\w-]+$/
const step = z.object({
  step_index: z.number().int().nonnegative(),
  type: z.string(),
  status: z.string().optional(),
  content: z.string().optional(),
  thinking: z.string().optional(),
  model: z.string().optional(),
  created_at: z.string().optional(),
  error: z.string().optional(),
  tool_calls: z.array(z.object({ name: z.string(), id: z.string().optional(), args: z.json().optional() })).optional(),
})
type Step = z.infer<typeof step>
type JsonValue = z.core.util.JSONType
const signatureFields = z.object({ command: z.string().optional(), file_path: z.string().optional() })
const inputFields = z.looseObject({ Path: z.string().optional(), DirectoryPath: z.string().optional() })
const BOUNDARIES = new Set(['PLANNER_RESPONSE', 'SYSTEM_MESSAGE', 'USER_INPUT', 'ERROR_MESSAGE'])
const READS = new Set(['read_file', 'view_file', 'view_file_outline', 'view_code_item', 'client_view_file', 'list_dir'])
const EDITS = new Set(['edit_file', 'write_file', 'write_to_file', 'replace_file_content', 'multi_replace_file_content'])
const COMMANDS = new Set(['run_command', 'bash', 'shell'])
const MAX_FILE_BYTES = 512 * 1024
const MAX_THINKING = 16_000
const RUNNING = new Set(['RUNNING', 'PENDING', 'IN_PROGRESS'])
const WAKES = new Set(['SYSTEM_MESSAGE', 'USER_INPUT'])
const STOPPED_NOTICE = 'The agent stopped this subagent before it replied.'
const UNFINISHED_NOTICE = 'The subagent was still working when the turn ended.'
const FINAL_POLLS_MS = [500, 1_000, 2_000, 4_000, 5_000, 6_000, 6_000, 5_500]

function decodeJson(text: string): JsonValue | undefined {
  try {
    return z.json().parse(JSON.parse(text))
  } catch {
    return undefined
  }
}

const argString = z.string()
const namedArgs = z.record(z.string(), z.json())
const resultStatus = new Map<string, 'failed' | 'completed'>([
  ['ERROR', 'failed'], ['FAILED', 'failed'], ['DONE', 'completed'], ['COMPLETED', 'completed'],
] as const)

function argumentValue(value: JsonValue | undefined): JsonValue | undefined {
  const text = argString.safeParse(value).data
  if (text === undefined) return value
  const decoded = decodeJson(text)
  return decoded === undefined ? value : decoded
}

function decodeArgs(args: JsonValue | undefined): JsonValue | undefined {
  const fields = namedArgs.safeParse(args).data
  return fields
    ? Object.fromEntries(Object.entries(fields).map(([key, value]) => [key, argumentValue(value) ?? null]))
    : argumentValue(args)
}

function kindOf(name: string): AcpToolCall['kind'] {
  if (COMMANDS.has(name)) return 'execute'
  if (READS.has(name)) return 'read'
  if (EDITS.has(name)) return 'edit'
  return 'other'
}

function toolCall(childId: string, planner: Step, call: NonNullable<Step['tool_calls']>[number], index: number, result?: Step): AcpToolCall {
  const input = decodeArgs(call.args)
  const fields = inputFields.safeParse(input).data
  const path = fields?.Path ?? fields?.DirectoryPath
  const status = result?.status && resultStatus.get(result.status)
  return {
    toolCallId: `${childId}:transcript-${planner.step_index}-${index}`,
    title: call.name,
    kind: kindOf(call.name),
    rawInput: input,
    ...(path && { locations: [{ path }] }),
    ...(status && { status, rawOutput: boundToolOutput(result?.error ?? result?.content ?? '') }),
  }
}

function signature(call: AcpToolCall): string {
  const path = inputFields.safeParse(call.rawInput).data
  const location = call.locations ?? (path?.Path ? [{ path: path.Path }] : undefined)
  const { toolName, toolInput } = presentAcpTool({
    kind: call.kind, title: call.title ?? null, rawInput: call.rawInput, locations: location, diff: null,
  })
  const input = toolInput ? decodeJson(toolInput) : undefined
  const fields = signatureFields.safeParse(input).data
  return JSON.stringify([toolName.replace(/^Run(?:ning)? /, '').replace(/\?$/, ''), fields?.command ?? fields?.file_path ?? ''])
}

async function readTail(storage: string, segments: readonly string[], limit: number): Promise<string> {
  const file = managedPath(storage, segments, 'file')
  if (!file) return ''
  try {
    const handle = await open(file.path, constants.O_RDONLY | constants.O_NOFOLLOW | constants.O_NONBLOCK)
    try {
      const info = await handle.stat()
      if (!info.isFile() || info.ino !== file.info.ino || info.dev !== file.info.dev) return ''
      const tailStart = Math.max(0, info.size - limit)
      const start = Math.max(0, tailStart - 1)
      const bytes = Buffer.alloc(info.size - start)
      const { bytesRead } = await handle.read(bytes, 0, bytes.length, start)
      const body = bytes.subarray(0, bytesRead)
      if (tailStart === 0) return body.toString('utf8')
      const newline = body.indexOf(0x0a)
      return newline === -1 ? '' : body.toString('utf8', newline + 1)
    } finally {
      await handle.close()
    }
  } catch {
    return ''
  }
}

interface Child {
  parent: string
  calls: Map<string, { id: string; signature: string; providerId?: string; nativeId?: string }>
  seen: Set<string>
  pending: Map<string, AcpToolCall>
  report: string
  lastText: string
  hasFinalReply: boolean
  state: AntigravityChildState | null
  model?: string
  baseline?: { through: number | null }
  source?: string
}

interface Card {
  count: number
  input?: string
  launch: 'running' | 'done' | 'adopted'
  isRunning: boolean
  report: string | null
  model?: string
}

interface CardSummary {
  children: number
  text: string
  isStopped: boolean
  model?: string
  settled: boolean
}

const newChild = (parent: string): Child => ({
  parent, calls: new Map(), seen: new Set(), pending: new Map(), report: '', lastText: '', hasFinalReply: false, state: null,
})

const isSettled = (child: Child) => child.hasFinalReply || (child.state !== null && child.state !== 'working')

export class AntigravityChildTranscript {
  private readonly children = new Map<string, Child>()
  private readonly streamed = new Map<string, { signature?: string; toolId: string }>()
  private readonly cards = new Map<string, Card>()
  private readonly ignored = new Set<string>()
  private readonly records: AntigravityChildRecords
  private readonly startedAt = Date.now()
  private rescanDue = true

  constructor(private readonly storage: string, private readonly rootId: string) {
    this.records = new AntigravityChildRecords(storage, rootId)
  }

  noteLaunch(toolCallId: string, childCount: number, input?: string): void {
    if (!this.cards.has(toolCallId)) this.cards.set(toolCallId, { count: childCount, input, launch: 'running', isRunning: false, report: null })
  }

  noteLaunchUpdate(toolCallId: string, status: AcpToolCall['status'], input?: string): void {
    const card = this.cards.get(toolCallId)
    if (!card) return
    if (status === 'failed' && card.launch === 'running') {
      this.cards.delete(toolCallId)
      return
    }
    if (status === 'completed' && card.launch === 'running') card.launch = 'done'
    if (input === undefined) return
    card.input = input
    card.model = undefined
  }

  rescan(): void {
    this.rescanDue = true
  }

  parentOf(childId: string): string | undefined {
    return this.children.get(childId)?.parent
  }

  claim(childId: string): string | undefined {
    const known = this.children.get(childId)?.parent
    if (known) return known
    const launch = this.records.launchOf(childId)
    if (!launch) return undefined
    this.attach(childId, launch)
    return launch.id
  }

  noteChild(childId: string, parent: string): void {
    if (this.cards.get(parent)?.launch === 'adopted' || this.children.has(childId)) return
    if (this.cards.has(parent)) this.children.set(childId, newChild(parent))
  }

  toolIdOf(childId: string, call: AcpToolCall): string {
    const known = this.streamed.get(call.toolCallId)
    if (known) return known.toolId
    const hasInput = !!call.kind || !!call.title || call.rawInput !== undefined
    const key = hasInput ? signature(call) : undefined
    const child = this.children.get(childId)
    const calls = child && [...child.calls.values()]
    const matched = calls?.find((candidate) => !candidate.nativeId && candidate.providerId === call.toolCallId)
      ?? (key === undefined ? undefined : calls?.find((candidate) => !candidate.nativeId && candidate.signature === key))
    if (!matched && !key) return call.toolCallId
    if (matched) matched.nativeId = call.toolCallId
    const toolId = matched?.id ?? call.toolCallId
    this.streamed.set(call.toolCallId, { signature: key, toolId })
    return toolId
  }

  async poll(normalizer: AcpTurnNormalizer): Promise<NormalizedEvent[]> {
    if (!idPattern.test(this.rootId) || (!this.cards.size && !this.rescanDue)) return []
    this.discover()
    const events: NormalizedEvent[] = []
    for (const [childId, child] of this.children) {
      child.state = this.records.stateOf(childId)
      const body = await readTail(this.storage, this.brain(childId, 'logs', 'transcript.jsonl'), MAX_FILE_BYTES)
      if (!body || body === child.source) continue
      child.source = body
      const steps = new Map<number, Step>()
      for (const line of body.split('\n')) {
        if (!line) continue
        const parsed = step.safeParse(decodeJson(line))
        if (parsed.success) steps.set(parsed.data.step_index, parsed.data)
      }
      this.project(childId, child, [...steps.values()].sort((a, b) => a.step_index - b.step_index), normalizer, events)
    }
    for (const [cardId, card] of this.cards) events.push(...this.present(cardId, card, false))
    return events
  }

  async drain(normalizer: AcpTurnNormalizer, signal: AbortSignal, emit: (event: NormalizedEvent) => void): Promise<void> {
    for (const event of await this.poll(normalizer)) emit(event)
    if (!this.cards.size) return
    for (const wait of FINAL_POLLS_MS) {
      if (signal.aborted || this.cardsSettled()) break
      await delay(wait, undefined, { signal }).catch(() => {})
      if (signal.aborted) return
      for (const event of await this.poll(normalizer)) emit(event)
      if (!this.children.size) break
    }
    if (signal.aborted) return
    for (const child of this.children.values()) {
      for (const [id, call] of child.pending) {
        for (const event of normalizer.projectToolCall({ ...call, toolCallId: id, status: 'failed' })) emit(event)
      }
      child.pending.clear()
    }
    for (const [cardId, card] of this.cards) for (const event of this.present(cardId, card, true)) emit(event)
  }

  private summary(cardId: string, card: Card): CardSummary {
    const children = [...this.children.values()].filter((child) => child.parent === cardId)
    const replies: string[] = []
    for (const child of children) {
      const text = child.report || (child.state === 'parked' ? child.lastText : '')
      if (text && !replies.includes(text)) replies.push(text)
    }
    const isStopped = !replies.length && children.some((child) => child.state === 'killed')
    const models = new Set(children.flatMap((child) => child.model ?? []))
    return {
      children: children.length,
      text: isStopped ? STOPPED_NOTICE : replies.join('\n\n'),
      isStopped,
      model: models.size === 1 ? [...models][0] : undefined,
      settled: children.length >= Math.max(card.count, 1) && children.every(isSettled),
    }
  }

  private present(cardId: string, card: Card, final: boolean): NormalizedEvent[] {
    const summary = this.summary(cardId, card)
    if (!summary.children) return []
    const events: NormalizedEvent[] = []
    if (!summary.settled && !final && card.launch !== 'running' && !card.isRunning) {
      events.push({ type: 'subagent_running', toolUseId: cardId })
      card.isRunning = true
      card.report = null
    }
    const { model } = summary
    if (model && card.input && model !== card.model && (card.isRunning || card.launch === 'running')) {
      events.push({ type: 'tool_call_update', toolId: cardId, toolInput: withExecutedModel(card.input, model) })
      card.model = model
    }
    const text = summary.text || (final && card.isRunning ? UNFINISHED_NOTICE : '')
    const isReady = final || (summary.settled && card.launch !== 'running')
    if (text && text !== card.report && isReady) {
      events.push({ type: 'tool_result', toolUseId: cardId, isSubagentReport: true, content: text, ...(summary.isStopped && { isError: true }) })
      card.report = text
      card.isRunning = false
    }
    return events
  }

  private project(childId: string, child: Child, steps: Step[], normalizer: AcpTurnNormalizer, events: NormalizedEvent[]): void {
    const baseline = child.baseline
    if (baseline && baseline.through === null) baseline.through = steps.at(-1)?.step_index ?? -1
    const isShown = (entry: Step) => !baseline || entry.step_index > baseline.through! || Date.parse(entry.created_at ?? '') >= this.startedAt
    for (let index = 0; index < steps.length; index++) {
      const planner = steps[index]!
      if (WAKES.has(planner.type) && planner.step_index > 0) {
        child.hasFinalReply = false
        child.report = ''
      }
      if (planner.type !== 'PLANNER_RESPONSE') continue
      const shown = isShown(planner)
      this.projectPlanner(childId, child, planner, shown, events)
      let next = index + 1
      for (const [callIndex, call] of (planner.tool_calls ?? []).entries()) {
        while (steps[next]?.type === 'CHECKPOINT') next++
        const candidate = steps[next]
        const result = candidate && !BOUNDARIES.has(candidate.type) ? steps[next++] : undefined
        if (shown) events.push(...this.projectTool(childId, child, toolCall(childId, planner, call, callIndex, result), normalizer, call.id))
      }
    }
  }

  private projectPlanner(childId: string, child: Child, planner: Step, shown: boolean, events: NormalizedEvent[]): void {
    const parentToolUseId = child.parent
    const model = planner.model?.trim()
    if (model) child.model = model
    if (!shown) return
    const key = String(planner.step_index)
    const done = !RUNNING.has(planner.status ?? '')
    const thinking = planner.thinking?.trim()
    const reply = planner.content?.trim().slice(0, 32_000)
    const hasCalls = !!planner.tool_calls?.length
    if (thinking && done && !child.seen.has(key + ':thinking')) {
      child.seen.add(key + ':thinking')
      events.push({ type: 'thinking', state: 'stop', thoughtId: `${childId}:thinking-${planner.step_index}`, text: thinking.slice(0, MAX_THINKING), parentToolUseId })
    }
    if (reply && done && !child.seen.has(key + ':reply')) {
      child.seen.add(key + ':reply')
      events.push({ type: 'assistant_message', text: reply, parentToolUseId })
    }
    child.hasFinalReply = !!reply && !hasCalls && done
    if (reply && !hasCalls) child.report = reply
    if (reply) child.lastText = reply
  }

  private projectTool(childId: string, child: Child, call: AcpToolCall, normalizer: AcpTurnNormalizer, nativeToolId?: string): NormalizedEvent[] {
    const providerId = nativeToolId && (nativeToolId.startsWith(childId + ':') ? nativeToolId : childId + ':' + nativeToolId)
    const id = call.toolCallId
    const existing = child.calls.get(id)
    if (existing?.nativeId || child.seen.has(id)) return []
    if (!existing) {
      const key = signature(call)
      const claimed = new Set([...child.calls.values()].map((entry) => entry.nativeId))
      const nativeId = providerId && this.streamed.has(providerId) ? providerId : [...this.streamed].find(([streamId, stream]) =>
        streamId.startsWith(childId + ':') && !claimed.has(streamId) && stream.signature === key,
      )?.[0]
      child.calls.set(id, { id, signature: key, providerId, nativeId })
      if (nativeId) return []
    }
    if (call.status) {
      child.pending.delete(id)
      child.seen.add(id)
    } else {
      if (child.pending.has(id)) return []
      child.pending.set(id, call)
    }
    return normalizer.projectToolCall(call)
  }

  private cardsSettled(): boolean {
    return [...this.cards].every(([cardId, card]) => this.summary(cardId, card).settled)
  }

  private brain(sessionId: string, folder: string, file: string): string[] {
    return ['brain', sessionId, '.system_generated', folder, file]
  }

  private attach(childId: string, launch: AntigravityChildLaunch): void {
    if (this.children.has(childId)) return
    let card = this.cards.get(launch.id)
    if (!card) {
      card = { count: 0, input: antigravityLaunchCardInput(launch), launch: 'adopted', isRunning: false, report: null }
      this.cards.set(launch.id, card)
    }
    const child = newChild(launch.id)
    if (card.launch === 'adopted') child.baseline = { through: null }
    this.children.set(childId, child)
  }

  private discover(): void {
    const rescan = this.rescanDue
    this.rescanDue = false
    for (const childId of this.records.childIds()) {
      if (this.children.has(childId) || (!rescan && this.ignored.has(childId))) continue
      const launch = this.records.launchOf(childId)
      if (!launch) continue
      const card = this.cards.get(launch.id)
      if ((card && card.launch !== 'adopted') || (rescan && this.records.stateOf(childId) === 'working')) {
        this.ignored.delete(childId)
        this.attach(childId, launch)
      } else {
        this.ignored.add(childId)
      }
    }
  }
}
