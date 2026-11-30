import { hostPathBaseName, sameHostPath } from '@solus/contracts/host-path'
import type { ProjectEntry } from '@solus/contracts/types'
import type { SettingsTab } from '../../../contexts/workspace/routing/route-registry'

/** Only pages with project-owned settings offer a project scope. */
export function supportsProjectScope(tab: SettingsTab): boolean {
  return tab === 'providers' || tab === 'source-control' || tab === 'mcp'
}

/**
 * The projects of a host as choices, with an empty choice first. Two projects
 * with one name show their paths. A selected folder the host has not listed
 * (a deep link, or a saved folder it no longer lists) stays a choice.
 */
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

/**
 * How a Settings page follows the host scope (docs/plans/settings-scope.md), as
 * T3 Code's scoped settings do:
 * - `values`: host settings with one control each. With all servers, a control
 *   shows the primary server's value, says Mixed when the servers differ, and a
 *   change writes to every server.
 * - `grouped`: host records and per-server tools. With all servers, the page
 *   shows each server under its name.
 * - `one-server`: the page needs one server (a sign-in, a folder on the host, a
 *   personal setting a signed-out host keeps). The menu has no All servers, and
 *   with all servers the page shows the primary server.
 */
export type SettingsHostPage = 'values' | 'grouped' | 'one-server'

const VALUE_PAGES: ReadonlySet<SettingsTab> = new Set<SettingsTab>(['host', 'telemetry'])
const GROUPED_PAGES: ReadonlySet<SettingsTab> = new Set<SettingsTab>(['tools', 'mcp', 'skills', 'integrations', 'devices', 'webhooks'])

export function settingsHostPage(tab: SettingsTab): SettingsHostPage {
  if (VALUE_PAGES.has(tab)) return 'values'
  if (GROUPED_PAGES.has(tab)) return 'grouped'
  return 'one-server'
}

/** One host setting across the servers in scope. */
export interface ScopedValue<T> {
  /** The first (primary) server's value; undefined while no server has answered. */
  value: T | undefined
  /** Another server has a different value: a change sets every server. */
  isMixed: boolean
}

export function scopedValue<T>(values: readonly (T | undefined)[], isEqual: (a: T, b: T) => boolean = Object.is): ScopedValue<T> {
  const known = values.filter((value): value is T => value !== undefined)
  const value = known[0]
  return { value, isMixed: value !== undefined && known.some((other) => !isEqual(value, other)) }
}

/** The first lock among the servers in scope: a write goes to every one, so one lock locks the control. */
export function firstLock<T>(locks: readonly (T | undefined)[]): T | undefined {
  return locks.find((lock) => lock !== undefined)
}
