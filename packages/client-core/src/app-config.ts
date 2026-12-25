import type { AppConfigField, AppConfigValue } from '@solus/contracts/apps'
import type { AgentMetadata } from '@solus/contracts/types'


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
