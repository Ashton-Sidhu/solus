import { readdirSync, readFileSync, type Stats } from 'node:fs'
import { z } from 'zod'
import { managedPath } from './antigravity-turn-outcome'

export type AntigravityChildState = 'working' | 'idle' | 'parked' | 'killed'

export interface AntigravityChildLaunch {
  id: string
  name: 'invoke_subagent' | 'swarm'
  input: z.core.util.JSONType | undefined
}

const ID = /^[\w-]+$/
const MAX_CHILDREN = 64
const MAX_MESSAGES = 256
const MAX_MESSAGE_BYTES = 64 * 1024
const MAX_RECORD_BYTES = 1024 * 1024
const KILLED = 'SUBAGENT_STATE_KILLED'

const launchCallSchema = z.object({ id: z.string().min(1), name: z.enum(['invoke_subagent', 'swarm']), argumentsJson: z.string().optional() })
const messageSchema = z.object({
  sender: z.string(),
  timestamp: z.string().optional(),
  sourceMetadata: z.object({
    conversationId: z.string().optional(),
    tool: z.object({ conversationId: z.string().optional(), toolCall: z.json().optional() }).optional(),
  }).optional(),
})
type ChildMessage = z.infer<typeof messageSchema>
const subagentSchema = z.object({ conversationId: z.string().optional(), state: z.string().optional() })
const memberSchema = z.object({
  conversation_id: z.string().optional(),
  role: z.string().optional(),
  killed: z.boolean().optional(),
  desired_state: z.string().optional(),
  phase: z.string().optional(),
  wake_mode: z.string().optional(),
})
const rosterSchema = z.object({ members: z.record(z.string(), memberSchema).optional() })

function decode(text: string | null): z.core.util.JSONType | undefined {
  if (text === null) return undefined
  try {
    return z.json().parse(JSON.parse(text))
  } catch {
    return undefined
  }
}

const timeOf = (message: ChildMessage, missing: number) => {
  const time = message.timestamp === undefined ? Number.NaN : Date.parse(message.timestamp)
  return Number.isNaN(time) ? missing : time
}

export class AntigravityChildRecords {
  private readonly files = new Map<string, { stamp: string; text: string | null }>()

  constructor(private readonly storage: string, private readonly rootId: string) {}

  childIds(): string[] {
    if (!ID.test(this.rootId)) return []
    return this.list(this.system(this.rootId, 'subagents'))
      .filter((name) => name.endsWith('.json') && ID.test(name.slice(0, -5)))
      .slice(-MAX_CHILDREN)
      .map((name) => name.slice(0, -5))
  }

  launchOf(childId: string): AntigravityChildLaunch | null {
    if (!ID.test(childId) || !ID.test(this.rootId)) return null
    for (const message of this.inbox(childId) ?? []) {
      const tool = message.sourceMetadata?.tool
      const call = launchCallSchema.safeParse(tool?.toolCall)
      if (message.sender !== this.rootId || !call.success || (tool?.conversationId && tool.conversationId !== this.rootId)) continue
      return { id: call.data.id, name: call.data.name, input: decode(call.data.argumentsJson ?? null) }
    }
    return null
  }

  stateOf(childId: string): AntigravityChildState | null {
    if (!ID.test(childId) || !ID.test(this.rootId)) return null
    const record = subagentSchema.safeParse(decode(this.read(this.system(this.rootId, 'subagents', `${childId}.json`), MAX_RECORD_BYTES)))
    if (record.success && record.data.state === KILLED && (!record.data.conversationId || record.data.conversationId === childId)) return 'killed'
    return this.memberState(childId) ?? this.reportState(childId)
  }

  private memberState(childId: string): AntigravityChildState | undefined {
    const member = this.member(childId)
    if (!member) return undefined
    if (member.killed || [member.desired_state, member.phase].some((state) => state === 'KILLED' || state === 'STOPPED')) return 'killed'
    return member.wake_mode === 'mentions' || member.wake_mode === 'anything' ? 'parked' : 'working'
  }

  private reportState(childId: string): AntigravityChildState | null {
    const parentInbox = this.inbox(this.rootId)
    if (!parentInbox) return null
    let reportedAt: number | undefined
    for (const message of parentInbox) {
      const sender = message.sender === 'system' ? message.sourceMetadata?.conversationId : message.sender
      if (sender === childId) reportedAt = Math.max(reportedAt ?? Number.NEGATIVE_INFINITY, timeOf(message, Number.POSITIVE_INFINITY))
    }
    if (reportedAt === undefined) return 'working'
    const childInbox = this.inbox(childId)
    if (!childInbox) return null
    return childInbox.some((message) => message.sender === this.rootId && timeOf(message, Number.NEGATIVE_INFINITY) > reportedAt) ? 'working' : 'idle'
  }

  private member(childId: string): z.infer<typeof memberSchema> | undefined {
    const roster = rosterSchema.safeParse(decode(this.read(this.system(this.rootId, 'swarm', 'members.json'), MAX_RECORD_BYTES)))
    if (!roster.success) return undefined
    return Object.values(roster.data.members ?? {}).find((member) => member.conversation_id === childId && member.role !== 'coordinator')
  }

  private inbox(sessionId: string): ChildMessage[] | null {
    const folder = this.system(sessionId, 'messages')
    const names = this.list(folder).filter((name) => name.endsWith('.json') && name !== 'read.json')
    if (names.length > MAX_MESSAGES) return null
    const messages: ChildMessage[] = []
    for (const name of names) {
      const message = messageSchema.safeParse(decode(this.read([...folder, name], MAX_MESSAGE_BYTES)))
      if (!message.success) return null
      messages.push(message.data)
    }
    return messages
  }

  private system(sessionId: string, ...rest: string[]): string[] {
    return ['brain', sessionId, '.system_generated', ...rest]
  }

  private list(segments: string[]): string[] {
    const folder = managedPath(this.storage, segments, 'directory')
    if (!folder) return []
    try {
      return readdirSync(folder.path).sort()
    } catch {
      return []
    }
  }

  private read(segments: string[], limit: number): string | null {
    const file = managedPath(this.storage, segments, 'file')
    if (!file || file.info.size > limit) return null
    const stamp = stampOf(file.info)
    const cached = this.files.get(file.path)
    if (cached?.stamp === stamp) return cached.text
    let text: string | null
    try {
      text = readFileSync(file.path, 'utf8')
    } catch {
      text = null
    }
    this.files.set(file.path, { stamp, text })
    return text
  }
}

const stampOf = (info: Stats) => `${info.ino}:${info.size}:${info.mtimeMs}`
