

import type { IssueSource } from '@solus/contracts/task-sources'

export interface TaskComposerFields {
  labels: boolean
  planning: boolean
}

export function composerFieldsFor(kind: IssueSource['kind'] | undefined): TaskComposerFields {
  switch (kind) {
    case 'github-repo':
      return { labels: true, planning: false }
    case 'linear-team':
    case 'jira-project':
    case 'jira-board':
      return { labels: true, planning: true }
    case 'github-project':
    case undefined:
      return { labels: false, planning: false }
  }
}

const ANOTHER_KEY = 'solus:task-composer-create-another'

export function loadCreateAnother(): boolean {
  try {
    return localStorage.getItem(ANOTHER_KEY) === '1'
  } catch {
    return false
  }
}

export function saveCreateAnother(on: boolean): void {
  try {
    localStorage.setItem(ANOTHER_KEY, on ? '1' : '0')
  } catch {
  }
}

const LAST_SOURCE_KEY = 'solus:task-composer-last-source'

export function loadLastTaskSource(): string | null {
  try {
    return localStorage.getItem(LAST_SOURCE_KEY)
  } catch {
    return null
  }
}

export function saveLastTaskSource(sourceKey: string): void {
  try {
    localStorage.setItem(LAST_SOURCE_KEY, sourceKey)
  } catch {
  }
}

function isoDay(d: Date): string {
  return `${d.getFullYear()}-${String(d.getMonth() + 1).padStart(2, '0')}-${String(d.getDate()).padStart(2, '0')}`
}

interface DuePreset {
  label: string
  iso: string
}

export function dueDatePresets(): DuePreset[] {
  const today = new Date()
  const tomorrow = new Date(today)
  tomorrow.setDate(today.getDate() + 1)
  const weekend = new Date(today)
  weekend.setDate(today.getDate() + ((6 - today.getDay() + 7) % 7))
  const nextWeek = new Date(today)
  nextWeek.setDate(today.getDate() + 7)
  return [
    { label: 'Today', iso: isoDay(today) },
    { label: 'Tomorrow', iso: isoDay(tomorrow) },
    { label: 'This weekend', iso: isoDay(weekend) },
    { label: 'Next week', iso: isoDay(nextWeek) },
  ]
}

export function pickerKeydown(e: KeyboardEvent, container: HTMLElement | null): void {
  if (!container || (e.key !== 'ArrowDown' && e.key !== 'ArrowUp')) return
  const items = Array.from(container.querySelectorAll<HTMLElement>('[data-pick-item]'))
  if (!items.length) return
  e.preventDefault()
  const idx = document.activeElement instanceof HTMLElement
    ? items.indexOf(document.activeElement)
    : -1
  const dir = e.key === 'ArrowDown' ? 1 : -1
  const next = items[(idx + dir + items.length) % items.length] ?? items[0]
  next.focus()
}

export function focusFirstItem(container: HTMLElement | null): void {
  if (!container) return
  const target =
    container.querySelector<HTMLElement>('[data-pick-item][data-selected="true"]') ??
    container.querySelector<HTMLElement>('[data-pick-item]')
  target?.focus()
}

export function addLabel(labels: string[], raw: string): string[] {
  const label = raw.trim()
  if (!label) return labels
  if (labels.some((l) => l.toLowerCase() === label.toLowerCase())) return labels
  return [...labels, label]
}

export function labelSuggestions(known: string[], selected: string[], query: string): string[] {
  const q = query.trim().toLowerCase()
  const chosen = new Set(selected.map((l) => l.toLowerCase()))
  return known
    .filter((l) => !chosen.has(l.toLowerCase()) && (!q || l.toLowerCase().includes(q)))
    .slice(0, 8)
}
