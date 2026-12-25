import { readFileSync, readdirSync } from 'node:fs'
import { basename, join } from 'node:path'
import { z } from 'zod'
import type { NormalizedEvent } from '@solus/contracts/types'


const REPLAYABLE_EVENT_TYPES = [
  'text_chunk',
  'thinking',
  'tool_call',
  'tool_call_update',
  'tool_call_complete',
  'tool_result',
  'tool_progress',
  'subagent_report',
  'subagent_running',
  'assistant_message',
  'background_task_started',
  'background_task_progress',
  'background_task_settled',
  'progress',
  'plan',
  'permission_request',
  'question_request',
  'usage',
  'context_compaction',
  'artifact_created',
  'status_card',
  'user_message',
  'agent_conversation_update',
] as const satisfies readonly NormalizedEvent['type'][]

export function isReplayableEventType(type: NormalizedEvent['type']): boolean {
  return REPLAYABLE_EVENT_TYPES.some((replayable) => replayable === type)
}

const replayEventHeadSchema = z.looseObject({ type: z.enum(REPLAYABLE_EVENT_TYPES) })

const replayEventSchema = z.custom<NormalizedEvent>(
  (value) => replayEventHeadSchema.safeParse(value).success,
  { message: `event.type must be one of: ${REPLAYABLE_EVENT_TYPES.join(', ')}` },
)

const entrySchema = z.discriminatedUnion('kind', [
  z.object({ kind: z.literal('scenario'), label: z.string().min(1) }).strict(),
  z.object({ kind: z.literal('turn') }).strict(),
  z.object({ kind: z.literal('event'), event: replayEventSchema, afterMs: z.number().int().nonnegative().optional() }).strict(),
])

export interface ReplayStep {
  event: NormalizedEvent
  afterMs?: number
}

export interface ReplayScenario {
  id: string
  label: string
  turns: ReplayStep[][]
}

export function parseReplayScenario(id: string, ndjson: string): ReplayScenario {
  let label: string | null = null
  const turns: ReplayStep[][] = []
  const lines = ndjson.split('\n')
  for (const [index, line] of lines.entries()) {
    if (!line.trim()) continue
    const where = `replay scenario "${id}" line ${index + 1}`
    let raw: unknown
    try {
      raw = JSON.parse(line)
    } catch {
      throw new Error(`${where} is not JSON`)
    }
    const parsed = entrySchema.safeParse(raw)
    if (!parsed.success) throw new Error(`${where}: ${parsed.error.issues.map((issue) => issue.message).join('; ')}`)
    const entry = parsed.data
    if (entry.kind === 'scenario') {
      if (label !== null || turns.length > 0) throw new Error(`${where}: the scenario header must be the first entry`)
      label = entry.label
    } else if (entry.kind === 'turn') {
      turns.push([])
    } else {
      const turn = turns.at(-1)
      if (!turn) throw new Error(`${where}: an event comes before the first turn`)
      turn.push(entry.afterMs === undefined ? { event: entry.event } : { event: entry.event, afterMs: entry.afterMs })
    }
  }
  if (label === null) throw new Error(`replay scenario "${id}" has no scenario header`)
  if (turns.length === 0) throw new Error(`replay scenario "${id}" has no turns`)
  return { id, label, turns }
}

export function loadReplayScenarios(directory: string): ReplayScenario[] {
  return readdirSync(directory)
    .filter((name) => name.endsWith('.ndjson'))
    .map((name) => parseReplayScenario(basename(name, '.ndjson'), readFileSync(join(directory, name), 'utf8')))
    .sort((a, b) => Number(b.id === 'showcase') - Number(a.id === 'showcase') || a.id.localeCompare(b.id))
}

const WORDS_PER_CHUNK = 3

export function streamChunks(text: string): string[] {
  const words = text.match(/\S+\s*|\s+/g) ?? []
  const chunks: string[] = []
  for (let index = 0; index < words.length; index += WORDS_PER_CHUNK) {
    chunks.push(words.slice(index, index + WORDS_PER_CHUNK).join(''))
  }
  return chunks.length === 0 ? [text] : chunks
}

const ID_FIELD_PATTERN = /"(toolId|toolUseId|parentToolUseId|planToolUseId|taskId|questionId)":"(?=[^"])/g

const ENVIRONMENT_PATTERN = /<env:([A-Za-z_][A-Za-z0-9_]*)>/g

export interface ReplayLive {
  workspace: string
  environment: Readonly<Record<string, string>>
  turnKey: string
}

export function materializeEvent(event: NormalizedEvent, live: ReplayLive): NormalizedEvent {
  const inJson = (value: string): string => JSON.stringify(value).slice(1, -1)
  const text = JSON.stringify(event)
    .replaceAll('<workspace>', () => inJson(live.workspace))
    .replace(ENVIRONMENT_PATTERN, (_text, name: string) => inJson(live.environment[name] ?? ''))
    .replace(ID_FIELD_PATTERN, `"$1":"${live.turnKey}-`)
  const materialized = replayEventSchema.parse(JSON.parse(text))
  if ((materialized.type === 'text_chunk' || materialized.type === 'assistant_message') && materialized.messageId) {
    return { ...materialized, messageId: `${live.turnKey}-${materialized.messageId}` }
  }
  if (materialized.type === 'status_card') {
    return { ...materialized, card: { ...materialized.card, id: `${live.turnKey}-${materialized.card.id}` } }
  }
  if (materialized.type === 'agent_conversation_update' && 'messageId' in materialized.update) {
    const update = { ...materialized.update, messageId: `${live.turnKey}-${materialized.update.messageId}` }
    if (update.phase === 'dispatched') update.dispatchedAt = Date.now()
    if (update.phase === 'settled') update.settledAt = Date.now()
    return { ...materialized, update }
  }
  return materialized
}
