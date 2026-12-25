import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import {
  promptUsageSchema,
  sessionSetupResultSchema,
  requestPermissionSchema,
  STOP_REASONS,
  toolKindSchema,
  type AcpSessionSetupResult,
  type AcpPermissionRequest,
  type AcpToolCall,
} from './acp-protocol'

type JsonValue = z.core.util.JSONType

const markerSchema = z.looseObject({}).nullish().catch(null)

const configOptionsV2Schema = z.array(z.looseObject({ configId: z.string() }).transform(({ configId, ...option }) => ({ ...option, id: configId })))

export const sessionSetupV2Schema = z.looseObject({
  sessionId: z.string().optional(),
  configOptions: configOptionsV2Schema.nullish(),
  availableCommands: z.array(z.json()).nullish(),
})

const contentBlockSchema = z.looseObject({ type: z.string(), text: z.string().optional() })
export type AcpV2ContentBlock = z.infer<typeof contentBlockSchema>
const contentListSchema = z.array(contentBlockSchema).nullish()

const diffChangeSchema = z.looseObject({ path: z.string().catch(''), oldPath: z.string().nullish().catch('') })
const toolContentSchema = z.union([
  z.looseObject({ type: z.literal('content'), content: contentBlockSchema }),
  z.looseObject({ type: z.literal('diff'), changes: z.array(diffChangeSchema).catch([{ path: '' }]), patch: z.looseObject({ format: z.string(), text: z.string() }).nullish().catch(null) }),
  z.looseObject({ type: z.literal('terminal'), terminalId: z.string() }),
  z.looseObject({ type: z.string() }).transform(() => ({ type: 'unknown' as const })),
])
export type AcpV2ToolContent = z.infer<typeof toolContentSchema>

const toolStatusSchema = z.enum(['pending', 'in_progress', 'paused', 'completed', 'failed', 'cancelled'])
  .transform((status) => status === 'paused' ? 'in_progress' : status === 'cancelled' ? 'failed' : status)

export const toolCallV2Schema = z.looseObject({
  toolCallId: z.string(),
  name: z.string().nullish().catch(null),
  title: z.string().nullish().catch(null),
  kind: toolKindSchema.nullish(),
  status: toolStatusSchema.nullish().catch(null),
  content: z.array(toolContentSchema).nullish(),
  locations: z.array(z.looseObject({ path: z.string(), line: z.number().nullish() })).nullish(),
  rawInput: z.json().optional(),
  rawOutput: z.json().optional(),
  _meta: z.json().optional(),
})
export type AcpV2ToolCall = z.infer<typeof toolCallV2Schema>

const requestErrorSchema = z.looseObject({ code: z.number().catch(-32603), message: z.string(), data: z.json().optional() })
export const stateV2Schema = z.looseObject({
  state: z.string(),
  stopReason: z.string().nullish().catch(null),
  error: requestErrorSchema.nullish().catch(null),
  usage: promptUsageSchema.nullish().catch(null),
})
export type AcpV2State = z.infer<typeof stateV2Schema>

const planEntrySchema = z.looseObject({ content: z.string(), status: z.string() })

export const sessionUpdateV2Schema = z.discriminatedUnion('sessionUpdate', [
  z.looseObject({ sessionUpdate: z.literal('agent_message_chunk'), messageId: z.string().catch(''), content: contentBlockSchema }),
  z.looseObject({ sessionUpdate: z.literal('agent_thought_chunk'), messageId: z.string().catch(''), content: contentBlockSchema }),
  z.looseObject({ sessionUpdate: z.literal('user_message_chunk'), messageId: z.string() }),
  z.looseObject({ sessionUpdate: z.literal('agent_message'), messageId: z.string(), content: contentListSchema }),
  z.looseObject({ sessionUpdate: z.literal('agent_thought'), messageId: z.string(), content: contentListSchema }),
  z.looseObject({ sessionUpdate: z.literal('user_message'), messageId: z.string() }),
  toolCallV2Schema.extend({ sessionUpdate: z.literal('tool_call_update') }),
  z.looseObject({ sessionUpdate: z.literal('tool_call_content_chunk'), toolCallId: z.string(), content: toolContentSchema }),
  z.looseObject({
    sessionUpdate: z.literal('terminal_update'),
    terminalId: z.string(),
    output: z.looseObject({ data: z.string() }).nullish(),
    exitStatus: z.looseObject({ exitCode: z.number().int().nullish() }).nullish(),
  }),
  z.looseObject({ sessionUpdate: z.literal('terminal_output_chunk'), terminalId: z.string(), data: z.string() }),
  z.looseObject({ sessionUpdate: z.literal('plan_update'), plan: z.looseObject({ type: z.string(), entries: z.array(planEntrySchema).optional() }) }),
  z.looseObject({ sessionUpdate: z.literal('plan_removed') }),
  z.looseObject({ sessionUpdate: z.literal('usage_update'), used: z.number().nullish(), size: z.number().nullish() }),
  z.looseObject({ sessionUpdate: z.literal('available_commands_update') }),
  z.looseObject({ sessionUpdate: z.literal('config_option_update'), configOptions: configOptionsV2Schema }),
  stateV2Schema.extend({ sessionUpdate: z.literal('state_update') }),
  z.looseObject({
    sessionUpdate: z.literal('subagent_update'),
    sessionId: z.string(),
    title: z.string().nullish(),
    description: z.string().nullish(),
    cwd: z.string().nullish(),
    capabilities: z.looseObject({ cancel: markerSchema }).nullish(),
    state: stateV2Schema.nullish(),
  }),
  z.looseObject({
    sessionUpdate: z.literal('session_message'),
    messageId: z.string(),
    senderSessionId: z.string().nullish(),
    recipientSessionId: z.string().nullish(),
    senderMessageId: z.string().nullish(),
    content: contentListSchema,
  }),
  z.looseObject({ sessionUpdate: z.literal('session_message_chunk'), messageId: z.string(), content: contentBlockSchema }),
])
export type AcpV2SessionUpdate = z.infer<typeof sessionUpdateV2Schema>
export type AcpV2SubagentUpdate = Extract<AcpV2SessionUpdate, { sessionUpdate: 'subagent_update' }>

export function isStopReason(value: string | null | undefined): value is (typeof STOP_REASONS)[number] {
  return STOP_REASONS.some((reason) => reason === value)
}

const permissionV2Schema = z.looseObject({
  sessionId: z.string(),
  title: z.string(),
  subject: z.looseObject({
    type: z.string(),
    toolCall: toolCallV2Schema.optional(),
    command: z.string().optional(),
    toolCallId: z.string().nullish(),
  }).nullish(),
  options: z.array(z.looseObject({ optionId: z.string(), name: z.string(), kind: z.string() })),
})

export interface AcpV2Permission {
  sessionId: string
  toolCall: AcpV2ToolCall | null
  request(merged: AcpToolCall | null): AcpPermissionRequest
}

export function permissionFromV2(params: JsonValue | undefined): AcpV2Permission {
  const { sessionId, title, subject, options } = permissionV2Schema.parse(params)
  const toolCall = subject?.type === 'tool_call' ? subject.toolCall ?? null : null
  const command = subject?.type === 'command' ? subject.command : undefined
  return {
    sessionId,
    toolCall,
    request: (merged) => requestPermissionSchema.parse({
      sessionId,
      toolCall: merged
        ? { ...merged, title: merged.title || title }
        : { toolCallId: subject?.toolCallId ?? randomUUID(), title: command === undefined || title.includes(command) ? title : `${title}: ${command}`, ...(command === undefined ? { kind: 'other' } : { kind: 'execute', rawInput: { command } }) },
      options: options.filter(({ kind }) => /^(allow|reject)_(once|always)$/.test(kind)),
    }),
  }
}

export function parseSessionSetup(raw: JsonValue | undefined, isV2: boolean): AcpSessionSetupResult {
  return sessionSetupResultSchema.parse((isV2 ? sessionSetupV2Schema.parse(raw ?? {}) : raw) ?? {})
}
