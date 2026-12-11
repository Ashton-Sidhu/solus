import type { WorkerModelSelection } from '@solus/contracts/settings'
import { modelLabelFor, REASONING_EFFORT_LABELS } from '@solus/contracts/types'

export interface PromptDraft {
  name: string
  prompt: string
  runsOn?: WorkerModelSelection
}

export interface PromptEntry extends PromptDraft {
  id: string
}

export function runsOnLabel({ provider, model, reasoningEffort }: WorkerModelSelection): string {
  const label = modelLabelFor(provider, model) ?? model
  return reasoningEffort ? `${label} · ${REASONING_EFFORT_LABELS[reasoningEffort]}` : label
}

export function isSamePrompt(a: PromptDraft, b: PromptDraft): boolean {
  return a.name === b.name
    && a.prompt === b.prompt
    && a.runsOn?.provider === b.runsOn?.provider
    && a.runsOn?.model === b.runsOn?.model
    && a.runsOn?.reasoningEffort === b.runsOn?.reasoningEffort
}

export function movedPrompt<Entry extends PromptEntry>(entries: readonly Entry[], id: string, offset: -1 | 1): Entry[] | null {
  const from = entries.findIndex((entry) => entry.id === id)
  const to = from + offset
  if (from < 0 || to < 0 || to >= entries.length) return null
  const next = [...entries]
  const [entry] = next.splice(from, 1)
  next.splice(to, 0, entry)
  return next
}

export function copyName(name: string, entries: readonly PromptEntry[]): string {
  const base = `${name} copy`
  const names = new Set(entries.map((entry) => entry.name))
  if (!names.has(base)) return base
  let count = 2
  while (names.has(`${base} ${count}`)) count += 1
  return `${base} ${count}`
}

export function unusedTemplates<Template extends PromptDraft>(templates: readonly Template[], entries: readonly PromptEntry[]): Template[] {
  return templates.filter((template) => !entries.some((entry) => entry.name === template.name))
}
