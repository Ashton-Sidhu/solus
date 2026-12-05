import type { PersonalSettings } from '@solus/contracts/settings'


export type StoredSidebarRowChoices = PersonalSettings['sidebarRowActions']

export type SidebarRowChoiceLane = 'shown' | 'hidden'

interface SidebarRowChoiceItem {
  readonly id: string
  readonly label: string
  readonly isShownByDefault: boolean
}

export const SIDEBAR_ROW_ACTIONS = [
  { id: 'pin', label: 'Pin', isShownByDefault: true },
  { id: 'snooze', label: 'Snooze', isShownByDefault: true },
  { id: 'wake', label: 'Wake', isShownByDefault: true },
  { id: 'complete', label: 'Mark done', isShownByDefault: true },
  { id: 'reopen', label: 'Reopen', isShownByDefault: true },
  { id: 'archive', label: 'Archive', isShownByDefault: true },
  { id: 'rename', label: 'Rename', isShownByDefault: false },
  { id: 'markUnread', label: 'Mark unread', isShownByDefault: false },
  { id: 'stop', label: 'Stop', isShownByDefault: false },
  { id: 'openBeside', label: 'Open beside', isShownByDefault: false },
  { id: 'fork', label: 'Fork', isShownByDefault: false },
  { id: 'more', label: 'More', isShownByDefault: false },
] as const satisfies readonly SidebarRowChoiceItem[]

export type SidebarRowActionId = (typeof SIDEBAR_ROW_ACTIONS)[number]['id']


export const SIDEBAR_TOOLTIP_ITEMS = [
  { id: 'project', label: 'Project', isShownByDefault: true },
  { id: 'task', label: 'Task', isShownByDefault: true },
  { id: 'agent', label: 'Agent and model', isShownByDefault: true },
  { id: 'host', label: 'Host', isShownByDefault: true },
  { id: 'branch', label: 'Branch', isShownByDefault: true },
  { id: 'status', label: 'Status', isShownByDefault: true },
  { id: 'lifecycle', label: 'Snoozed or done', isShownByDefault: false },
  { id: 'pullRequest', label: 'Pull request', isShownByDefault: false },
  { id: 'owner', label: 'Owner', isShownByDefault: false },
  { id: 'path', label: 'Folder', isShownByDefault: false },
  { id: 'created', label: 'Started', isShownByDefault: false },
] as const satisfies readonly SidebarRowChoiceItem[]

export type SidebarTooltipItemId = (typeof SIDEBAR_TOOLTIP_ITEMS)[number]['id']

export interface SidebarRowChoices<Id extends string> {
  readonly shown: readonly Id[]
  readonly hidden: readonly Id[]
  readonly foreign: { readonly shown: readonly string[]; readonly hidden: readonly string[] }
}

type Catalog<Id extends string> = ReadonlyArray<{ readonly id: Id; readonly label: string; readonly isShownByDefault: boolean }>

export function resolveSidebarRowChoices<Id extends string>(catalog: Catalog<Id>, stored: StoredSidebarRowChoices): SidebarRowChoices<Id> {
  const known = new Map<string, Id>(catalog.map((item) => [item.id, item.id]))
  const placed = new Set<Id>()
  const shown: Id[] = []
  const hidden: Id[] = []
  const foreignShown: string[] = []
  const foreignHidden: string[] = []
  const place = (values: readonly string[] | undefined, into: Id[], unknown: string[]) => {
    for (const value of values ?? []) {
      const id = known.get(value)
      if (id === undefined) unknown.push(value)
      else if (!placed.has(id)) {
        placed.add(id)
        into.push(id)
      }
    }
  }
  place(stored.shown, shown, foreignShown)
  place(stored.hidden, hidden, foreignHidden)
  for (const item of catalog) {
    if (!placed.has(item.id)) (item.isShownByDefault ? shown : hidden).push(item.id)
  }
  return { shown, hidden, foreign: { shown: foreignShown, hidden: foreignHidden } }
}

export function storedSidebarRowChoices<Id extends string>(catalog: Catalog<Id>, choices: SidebarRowChoices<Id>): StoredSidebarRowChoices {
  const defaults = resolveSidebarRowChoices(catalog, {})
  const isDefault =
    choices.foreign.shown.length === 0 &&
    choices.foreign.hidden.length === 0 &&
    choices.shown.join() === defaults.shown.join() &&
    choices.hidden.join() === defaults.hidden.join()
  if (isDefault) return {}
  return { shown: [...choices.shown, ...choices.foreign.shown], hidden: [...choices.hidden, ...choices.foreign.hidden] }
}

export function isSidebarRowChoiceShown<Id extends string>(choices: SidebarRowChoices<Id>, id: Id): boolean {
  return choices.shown.includes(id)
}

export function laneOfSidebarRowChoice<Id extends string>(choices: SidebarRowChoices<Id>, id: Id): SidebarRowChoiceLane | null {
  if (choices.shown.includes(id)) return 'shown'
  return choices.hidden.includes(id) ? 'hidden' : null
}

export function moveSidebarRowChoice<Id extends string>(choices: SidebarRowChoices<Id>, id: Id, lane: SidebarRowChoiceLane, index: number): SidebarRowChoices<Id> {
  if (laneOfSidebarRowChoice(choices, id) === null) return choices
  const shown = choices.shown.filter((candidate) => candidate !== id)
  const hidden = choices.hidden.filter((candidate) => candidate !== id)
  const into = lane === 'shown' ? shown : hidden
  into.splice(Math.max(0, Math.min(index, into.length)), 0, id)
  return { shown, hidden, foreign: choices.foreign }
}

export function dropSidebarRowChoice<Id extends string>(choices: SidebarRowChoices<Id>, id: Id, lane: SidebarRowChoiceLane, insertion: number): SidebarRowChoices<Id> {
  const from = laneOfSidebarRowChoice(choices, id)
  if (from === null) return choices
  const at = (from === 'shown' ? choices.shown : choices.hidden).indexOf(id)
  const index = from === lane && at < insertion ? insertion - 1 : insertion
  if (from === lane && at === index) return choices
  return moveSidebarRowChoice(choices, id, lane, index)
}

export function stepSidebarRowChoice<Id extends string>(
  choices: SidebarRowChoices<Id>,
  id: Id,
  direction: 'left' | 'right' | 'up' | 'down',
): SidebarRowChoices<Id> | null {
  const lane = laneOfSidebarRowChoice(choices, id)
  if (lane === null) return null
  const items = lane === 'shown' ? choices.shown : choices.hidden
  const at = items.indexOf(id)
  if (direction === 'left' || direction === 'right') {
    const index = at + (direction === 'left' ? -1 : 1)
    return index < 0 || index >= items.length ? null : moveSidebarRowChoice(choices, id, lane, index)
  }
  const target: SidebarRowChoiceLane = direction === 'up' ? 'shown' : 'hidden'
  return target === lane ? null : moveSidebarRowChoice(choices, id, target, at)
}

function choicesReader<Id extends string>(catalog: Catalog<Id>): (stored: StoredSidebarRowChoices) => SidebarRowChoices<Id> {
  let cachedKey: string | null = null
  let cached = resolveSidebarRowChoices(catalog, {})
  return (stored) => {
    const key = JSON.stringify(stored)
    if (key !== cachedKey) {
      cachedKey = key
      cached = resolveSidebarRowChoices(catalog, stored)
    }
    return cached
  }
}

export const sidebarRowActionsOf = choicesReader(SIDEBAR_ROW_ACTIONS)
export const DEFAULT_SIDEBAR_ROW_ACTIONS = resolveSidebarRowChoices(SIDEBAR_ROW_ACTIONS, {})
export const sidebarTooltipItemsOf = choicesReader(SIDEBAR_TOOLTIP_ITEMS)

export interface SidebarRowActionFacts {
  readonly hasTab: boolean
  readonly canPin: boolean
  readonly isPinned: boolean
  readonly canSnooze: boolean
  readonly isSnoozed: boolean
  readonly isDone: boolean
  readonly isRunning: boolean
  readonly isUnread: boolean
  readonly canDrive: boolean
}

const ACTION_AVAILABILITY = {
  pin: (facts) => facts.canPin && !facts.isPinned,
  snooze: (facts) => facts.canSnooze && !facts.isDone && !facts.isSnoozed,
  wake: (facts) => facts.canSnooze && !facts.isDone && facts.isSnoozed,
  complete: (facts) => !facts.isDone,
  reopen: (facts) => facts.isDone,
  archive: () => true,
  rename: (facts) => facts.hasTab && facts.canDrive,
  markUnread: (facts) => !facts.isUnread,
  stop: (facts) => facts.hasTab && facts.canDrive && facts.isRunning,
  openBeside: (facts) => facts.hasTab,
  fork: (facts) => facts.hasTab && facts.canDrive,
  more: () => true,
} satisfies Record<SidebarRowActionId, (facts: SidebarRowActionFacts) => boolean>

export function isSidebarRowActionAvailable(id: SidebarRowActionId, facts: SidebarRowActionFacts): boolean {
  return ACTION_AVAILABILITY[id](facts)
}

export function isSidebarRowCustomized(
  settings: Pick<PersonalSettings, 'sidebarRowLayout' | 'sidebarRowActions' | 'sidebarTooltipItems'>,
): boolean {
  return [settings.sidebarRowLayout, settings.sidebarRowActions, settings.sidebarTooltipItems].some((value) => Object.keys(value).length > 0)
}
