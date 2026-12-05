import { appConfigValueProblem, type AppConfigField, type AppConfigState, type AppConfigValue } from '@solus/contracts/apps'
import type { AgentMetadata } from '@solus/contracts/types'


export type ConfigDraftResult = { value: AppConfigValue; problem: null } | { value: null; problem: string }

export function parseConfigDraft(field: AppConfigField, draft: string): ConfigDraftResult {
  let value: AppConfigValue = draft
  if (field.type === 'number') {
    if (draft.trim() === '') return { value: null, problem: `${field.label} takes a number.` }
    value = Number(draft)
  }
  const problem = appConfigValueProblem(field, value)
  return problem ? { value: null, problem } : { value, problem: null }
}

export type ConfigCommit = { kind: 'save'; value: AppConfigValue } | { kind: 'unchanged' } | { kind: 'invalid'; problem: string }

export function configCommit(field: AppConfigState, draft: string): ConfigCommit {
  const parsed = parseConfigDraft(field, draft)
  if (parsed.problem !== null) return { kind: 'invalid', problem: parsed.problem }
  return parsed.value === field.value ? { kind: 'unchanged' } : { kind: 'save', value: parsed.value }
}

export function configRangeHint(field: AppConfigField): string | null {
  if (field.type !== 'number') return null
  const whole = field.integer ? 'A whole number' : 'A number'
  if (field.min !== undefined && field.max !== undefined) return `${whole} from ${field.min} to ${field.max}.`
  if (field.min !== undefined) return `${whole}, at least ${field.min}.`
  if (field.max !== undefined) return `${whole}, at most ${field.max}.`
  return null
}

export function configValueText(field: AppConfigField, value: AppConfigValue): string {
  if (field.type === 'boolean') return value === true ? 'On' : 'Off'
  if (field.type === 'choice') return field.options.find((option) => option.value === value)?.label ?? String(value)
  if (field.type === 'model') return value === '' ? DEFAULT_MODEL_LABEL : String(value)
  return value === '' ? 'Empty' : String(value)
}

export const DEFAULT_MODEL_LABEL = 'Solus default'

export function modelSettingOptions(agents: readonly AgentMetadata[], current: string): { value: string; label: string }[] {
  const options = [{ value: '', label: DEFAULT_MODEL_LABEL }]
  for (const agent of agents) {
    if (agent.available === false) continue
    for (const model of agent.models) options.push({ value: model.id, label: `${agent.label} · ${model.label}` })
  }
  if (current && !options.some((option) => option.value === current)) options.push({ value: current, label: `${current} (not on this host)` })
  return options
}
