import { hostPathBaseName, sameHostPath } from '@solus/contracts/host-path'
import type { ProjectEntry } from '@solus/contracts/types'
import type { SettingsTab } from '../../../contexts/workspace/routing/route-registry'

export function supportsProjectScope(tab: SettingsTab): boolean {
  return tab === 'providers' || tab === 'source-control' || tab === 'mcp'
}

export function settingsProjectChoices(projects: ProjectEntry[], selected?: string | null, emptyLabel = 'All projects') {
  const labels = projects.map((project) => project.folderName || hostPathBaseName(project.path) || project.path)
  const counts = new Map<string, number>()
  for (const label of labels) counts.set(label, (counts.get(label) ?? 0) + 1)
  const choices = projects.map((project, index) => ({
    value: selected && sameHostPath(project.path, selected) ? selected : project.path,
    label: counts.get(labels[index]!)! > 1 ? `${labels[index]} · ${project.path}` : labels[index]!,
  }))
  if (selected && !choices.some((choice) => choice.value === selected)) choices.unshift({ value: selected, label: hostPathBaseName(selected) || selected })
  return [{ value: '', label: emptyLabel }, ...choices]
}

export type SettingsHostPage = 'values' | 'grouped' | 'one-server'

const VALUE_PAGES: ReadonlySet<SettingsTab> = new Set<SettingsTab>(['host', 'telemetry'])
const GROUPED_PAGES: ReadonlySet<SettingsTab> = new Set<SettingsTab>(['tools', 'mcp', 'skills', 'integrations', 'devices', 'webhooks'])

export function settingsHostPage(tab: SettingsTab): SettingsHostPage {
  if (VALUE_PAGES.has(tab)) return 'values'
  if (GROUPED_PAGES.has(tab)) return 'grouped'
  return 'one-server'
}

export interface ScopedValue<T> {
  value: T | undefined
  isMixed: boolean
}

export function scopedValue<T>(values: readonly (T | undefined)[], isEqual: (a: T, b: T) => boolean = Object.is): ScopedValue<T> {
  const known = values.filter((value): value is T => value !== undefined)
  const value = known[0]
  return { value, isMixed: value !== undefined && known.some((other) => !isEqual(value, other)) }
}

export function firstLock<T>(locks: readonly (T | undefined)[]): T | undefined {
  return locks.find((lock) => lock !== undefined)
}
