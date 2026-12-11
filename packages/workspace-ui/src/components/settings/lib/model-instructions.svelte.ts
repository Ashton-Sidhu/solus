import type { SettingsContext } from '../../../contexts'

export function saveModelInstructions(settings: SettingsContext, modelId: string, text: string): boolean {
  const next = { ...$state.snapshot(settings.modelInstructions) }
  if (text.trim()) next[modelId] = text
  else delete next[modelId]
  return settings.setPersonal('modelInstructions', next)
}
