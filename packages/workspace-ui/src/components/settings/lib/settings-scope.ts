import type { ApplyPage } from '@solus/client-core/apply-settings'
import { hostPathBaseName, sameHostPath } from '@solus/contracts/host-path'
import type { FolderEntry } from '@solus/contracts/types'
import type { SettingsTab } from '../../../contexts/workspace/routing/route-registry'

export function supportsProjectScope(tab: SettingsTab): boolean {
  return tab === 'providers' || tab === 'source-control' || tab === 'mcp'
}

export function settingsProjectChoices(projects: FolderEntry[], selected?: string | null, emptyLabel = 'All projects') {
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

/** The part of the apply-settings catalog that this tab shows. */
export function applyPageOf(tab: SettingsTab): ApplyPage | null {
  switch (tab) {
    case 'general':
    case 'appearance':
    case 'chat':
    case 'notifications':
    case 'voice':
    case 'providers':
    case 'sessions':
    case 'tools':
    case 'source-control':
    case 'review':
    case 'api-access':
    case 'host':
    case 'telemetry':
      return tab
    default:
      return null
  }
}

export type SettingsHostPage = 'values' | 'all-servers' | 'one-server'

const VALUE_PAGES: ReadonlySet<SettingsTab> = new Set<SettingsTab>(['sharing'])
const ALL_SERVER_PAGES: ReadonlySet<SettingsTab> = new Set<SettingsTab>(['webhooks'])

export function settingsHostPage(tab: SettingsTab): SettingsHostPage {
  if (VALUE_PAGES.has(tab)) return 'values'
  if (ALL_SERVER_PAGES.has(tab)) return 'all-servers'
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

export interface PlacedValue<T> {
  place: string
  value: T | undefined
}

export interface ValueGroup<T> {
  value: T
  places: string[]
}

export function valueGroups<T>(placed: readonly PlacedValue<T>[], isEqual: (a: T, b: T) => boolean = Object.is): ValueGroup<T>[] {
  const groups: ValueGroup<T>[] = []
  for (const { place, value } of placed) {
    if (value === undefined) continue
    const group = groups.find((known) => isEqual(known.value, value))
    if (group) group.places.push(place)
    else groups.push({ value, places: [place] })
  }
  return groups
}
