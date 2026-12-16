import { z } from 'zod'
import type { AgentSlashCommand } from '@solus/contracts/types'
import type { AgentRunRequest } from '../agent-runner'
import type { AcpRequestLimits } from './acp-connection'
import { modelsOffered } from './acp-agent-report'
import { configOptionSchema, type AcpConfigOption, type AcpSessionUpdate } from './acp-protocol'
import type { LiveSession } from './acp-session-state'

const choiceSchema = z.object({ value: z.string() })
const valuesSchema = z.array(z.union([
  choiceSchema.transform((choice) => [choice.value]),
  z.object({ options: z.array(choiceSchema) }).transform((group) => group.options.map((choice) => choice.value)),
])).catch([])

function valuesOf(option: AcpConfigOption): string[] {
  return valuesSchema.parse(option.options ?? []).flat()
}

function wantedMode(request: Pick<AgentRunRequest, 'permissionMode' | 'unattended'>, offered: string[]): string | null {
  if (request.permissionMode === 'plan' && !request.unattended && offered.includes('plan')) return 'plan'
  if (request.permissionMode === 'auto' && offered.includes('auto')) return 'auto'
  return offered.includes('default') ? 'default' : null
}

export function currentMode(live: Pick<LiveSession, 'configOptions' | 'modes'>): string | null {
  const option = live.configOptions.find((candidate) => candidate.category === 'mode')
  if (option) return z.string().safeParse(option.currentValue).data ?? null
  return live.modes?.currentModeId ?? null
}

export function currentModel(live: Pick<LiveSession, 'configOptions'>): string | null {
  return z.string().safeParse(live.configOptions.find((option) => option.id === 'model')?.currentValue).data ?? null
}

export async function applyMode(live: LiveSession, request: AgentRunRequest, limits: AcpRequestLimits): Promise<void> {
  const option = live.configOptions.find((candidate) => candidate.category === 'mode')
  if (option) {
    const wanted = wantedMode(request, valuesOf(option))
    if (!wanted || option.currentValue === wanted) return
    await live.connection.request('session/set_config_option', { sessionId: live.agentSessionId, configId: option.id, ...(live.terminals && { type: 'id' }), value: wanted }, limits)
    option.currentValue = wanted
    return
  }
  const modes = live.modes
  const wanted = modes ? wantedMode(request, modes.availableModes.map((mode) => mode.id)) : null
  if (!modes || !wanted || modes.currentModeId === wanted) return
  await live.connection.request('session/set_mode', { sessionId: live.agentSessionId, modeId: wanted }, limits)
  modes.currentModeId = wanted
}

export async function applyModel(live: LiveSession, request: AgentRunRequest, label: string, limits: AcpRequestLimits): Promise<void> {
  const modelOption = live.configOptions.find((option) => option.id === 'model')
  const models = modelsOffered({ configOptions: live.configOptions })
  if (request.model && models.length > 0 && !models.some((model) => request.model === model.id || request.model!.startsWith(`${model.id}-`))) {
    throw new Error(`${label} does not offer the model ${request.model} to this account. Choose another model.`)
  }
  const newModel = request.model && modelOption?.currentValue !== request.model ? request.model : null
  if (newModel) {
    if (live.terminals && modelOption) {
      await live.connection.request('session/set_config_option', { sessionId: live.agentSessionId, configId: modelOption.id, type: 'id', value: newModel }, limits)
    } else if (!live.terminals) await live.connection.request('session/set_model', { sessionId: live.agentSessionId, modelId: newModel }, limits)
    if (modelOption) modelOption.currentValue = newModel
  }
  const thinking = live.configOptions.find((option) => option.category === 'thought_level')
  const effort = request.reasoningEffort
  if (!thinking || !effort || (newModel === null && thinking.currentValue === effort)) return
  const offered = (request.model ? live.report.reasoningLevelsOf(request.model) : undefined) ?? valuesOf(thinking)
  if (!offered.includes(effort)) return
  await live.connection.request('session/set_config_option', { sessionId: live.agentSessionId, configId: thinking.id, ...(live.terminals && { type: 'id' }), value: effort }, limits)
  thinking.currentValue = effort
}

export function takeSessionSetting(live: LiveSession, update: AcpSessionUpdate): boolean {
  if (update.sessionUpdate === 'config_option_update') {
    const options = z.array(configOptionSchema).safeParse(update.configOptions)
    if (options.success) live.configOptions = options.data
    return true
  }
  if (update.sessionUpdate === 'current_mode_update') {
    const mode = z.object({ currentModeId: z.string() }).safeParse(update)
    if (mode.success && live.modes) live.modes.currentModeId = mode.data.currentModeId
    return true
  }
  if (update.sessionUpdate !== 'available_commands_update') return false
  live.report.keepCommands(update.availableCommands.map((command): AgentSlashCommand => {
    const entry: AgentSlashCommand = { name: command.name, description: command.description }
    if (command.input?.hint) entry.argumentHint = command.input.hint
    return entry
  }))
  return true
}
