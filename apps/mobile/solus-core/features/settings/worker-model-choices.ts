import type { WorkerModelSelection } from '@solus/contracts/settings'
import { SESSION_AGENT_IDS } from '@solus/contracts/types'
import { PROVIDERS, modelChoices } from '../conversation/lib/run-settings'

export interface WorkerModelChoice {
  key: string
  label: string
  selection: WorkerModelSelection | null
}

export function workerModelChoices(current: WorkerModelSelection | null, offLabel: string): WorkerModelChoice[] {
  const models = PROVIDERS.flatMap((provider) => {
    const id = SESSION_AGENT_IDS.find((agent) => agent === provider.id)
    if (!id) return []
    return modelChoices(id, current?.provider === id ? current.model : null).map((model): WorkerModelChoice => ({
      key: `${id}:${model.id}`,
      label: `${provider.label} · ${model.label}`,
      selection: { provider: id, model: model.id, reasoningEffort: undefined },
    }))
  })
  if (current && !models.some((choice) => isWorkerModelChoiceSelected(choice, current))) {
    models.push({ key: `${current.provider}:${current.model}`, label: current.model, selection: current })
  }
  return [{ key: 'off', label: offLabel, selection: null }, ...models]
}

export function isWorkerModelChoiceSelected(choice: WorkerModelChoice, current: WorkerModelSelection | null): boolean {
  return choice.selection === null
    ? current === null
    : current?.provider === choice.selection.provider && current.model === choice.selection.model
}

export function workerModelAfterChoice(choice: WorkerModelChoice, current: WorkerModelSelection | null): WorkerModelSelection | null {
  return isWorkerModelChoiceSelected(choice, current) ? current : choice.selection
}
