import { KEYBINDINGS, bindingsForScope, type BindingId } from './manifest'
import { comboEquals, defaultCombo, formatCombo } from './match'
import type { BindingDef, KeyCombo, Scope } from './types'

export type BindingOverrides = Record<string, KeyCombo | null>

export const KEYBINDING_CATEGORIES: { key: string; label: string; scopes: Scope[] }[] = [
  { key: 'global', label: 'Global', scopes: ['global'] },
  { key: 'diff-panel', label: 'Diff Panel', scopes: ['diff-panel'] },
  { key: 'workspace', label: 'Workspace', scopes: ['workspace', 'attachment-preview', 'browser-pane', 'app-surface'] },
  { key: 'editors', label: 'Editors', scopes: ['conversation', 'composer', 'file-editor', 'files-pane', 'plan-modal', 'document-modal'] },
  { key: 'pages', label: 'Pages', scopes: ['automations', 'insights', 'tasks', 'prs', 'notifications'] },
  { key: 'review', label: 'Review & Annotate', scopes: ['plan-action-bar', 'pr-review'] },
  { key: 'overlays', label: 'Overlays', scopes: ['command-palette', 'task-picker', 'go-to-file', 'project-search'] },
]

export const SCOPE_LABELS = {
  global: 'Global',
  conversation: 'Conversation',
  'diff-panel': 'Diff Panel',
  workspace: 'Workspace',
  'attachment-preview': 'Attachment preview',
  'browser-pane': 'Browser pane',
  'app-surface': 'App',
  composer: 'Composer',
  'file-editor': 'File editor',
  'files-pane': 'Files pane',
  'plan-modal': 'Plan modal',
  'document-modal': 'Document modal',
  automations: 'Automations',
  insights: 'Insights',
  tasks: 'Issues',
  prs: 'Pull requests',
  notifications: 'Notifications',
  'plan-action-bar': 'Plan review',
  'pr-review': 'Pull request review',
  'command-palette': 'Command palette',
  'task-picker': 'Search',
  'go-to-file': 'Go to file',
  'project-search': 'Project search',
} satisfies Partial<Record<Scope, string>>

export const ALL_LISTED_SCOPES: Scope[] = KEYBINDING_CATEGORIES.flatMap((c) => c.scopes)

export function scopeLabel(scope: Scope): string {
  return SCOPE_LABELS[scope as keyof typeof SCOPE_LABELS] ?? scope
}

export function isBindingId(value: string): value is BindingId {
  return value in KEYBINDINGS
}

export function effectiveCombo(id: BindingId, overrides: BindingOverrides): KeyCombo | null {
  const override = overrides[id]
  return override === undefined ? defaultCombo(KEYBINDINGS[id]) : override
}

export function isOverridden(id: BindingId, overrides: BindingOverrides): boolean {
  return id in overrides
}

export function conflictLabels(overrides: BindingOverrides): Map<BindingId, string> {
  const rows = (Object.entries(KEYBINDINGS) as Array<[BindingId, BindingDef]>)
    .map(([id, def]) => ({ id, def, combo: effectiveCombo(id, overrides), custom: id in overrides }))
  const conflicts = new Map<BindingId, string>()
  for (const row of rows) {
    if (!row.combo) continue
    for (const other of rows) {
      if (other.id === row.id || !other.combo) continue
      if (!row.custom && !other.custom) continue
      if (other.def.scope !== row.def.scope && other.def.scope !== 'global' && row.def.scope !== 'global') continue
      if (comboEquals(row.combo, other.combo)) {
        conflicts.set(row.id, other.def.label)
        break
      }
    }
  }
  return conflicts
}

export function withBinding(id: BindingId, combo: KeyCombo, overrides: BindingOverrides): BindingOverrides {
  const next = { ...overrides }
  const fallback = defaultCombo(KEYBINDINGS[id])
  if (fallback && comboEquals(combo, fallback)) delete next[id]
  else next[id] = combo
  return next
}

export function withBindingRemoved(id: BindingId, overrides: BindingOverrides): BindingOverrides {
  const next = { ...overrides }
  if (defaultCombo(KEYBINDINGS[id]) === null) delete next[id]
  else next[id] = null
  return next
}

export function withoutBinding(id: BindingId, overrides: BindingOverrides): BindingOverrides {
  const next = { ...overrides }
  delete next[id]
  return next
}

export function matchesQuery(def: BindingDef, combo: KeyCombo | null, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  return (
    def.label.toLowerCase().includes(q) ||
    scopeLabel(def.scope).toLowerCase().includes(q) ||
    def.group.toLowerCase().includes(q) ||
    (combo === null
      ? 'unassigned'.includes(q)
      : formatCombo(combo).join('').toLowerCase().includes(q))
  )
}

export function groupsForScope(scope: Scope): Array<{ group: string; rows: Array<{ id: BindingId; def: BindingDef }> }> {
  const order: string[] = []
  const map = new Map<string, Array<{ id: BindingId; def: BindingDef }>>()
  for (const [id, def] of bindingsForScope(scope)) {
    let rows = map.get(def.group)
    if (!rows) {
      rows = []
      map.set(def.group, rows)
      order.push(def.group)
    }
    rows.push({ id, def })
  }
  return order.map((group) => ({ group, rows: map.get(group)! }))
}
