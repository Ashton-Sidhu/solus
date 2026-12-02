import { describe, expect, test } from 'bun:test'
import { DEFAULT_PERSONAL_SETTINGS, knownPersonalSettings } from '@solus/contracts/settings'
import {
  SIDEBAR_ROW_ACTIONS,
  SIDEBAR_TOOLTIP_ITEMS,
  dropSidebarRowChoice,
  isSidebarRowActionAvailable,
  isSidebarRowCustomized,
  moveSidebarRowChoice,
  resolveSidebarRowChoices,
  sidebarRowActionsOf,
  stepSidebarRowChoice,
  storedSidebarRowChoices,
  type SidebarRowActionFacts,
} from '../../packages/workspace-ui/src/components/session/lib/sidebar-row-hover'
import { sessionLifecycleLabel } from '../../packages/workspace-ui/src/components/session/lib/session-lifecycle'

const defaultActions = () => resolveSidebarRowChoices(SIDEBAR_ROW_ACTIONS, {})

describe('sidebar row hover actions and tooltip', () => {
  test('a person who never chooses keeps the row as it was, and the new choices stay off', () => {
    const actions = defaultActions()
    expect(actions.shown).toEqual(['pin', 'snooze', 'wake', 'complete', 'reopen', 'archive'])
    expect(actions.hidden).toEqual(['rename', 'markUnread', 'stop', 'openBeside', 'fork', 'more'])
    const tooltip = resolveSidebarRowChoices(SIDEBAR_TOOLTIP_ITEMS, {})
    expect(tooltip.shown).toEqual(['project', 'task', 'agent', 'host', 'branch', 'status'])
    expect(tooltip.hidden).toEqual(['lifecycle', 'pullRequest', 'owner', 'path', 'created'])
    expect(isSidebarRowCustomized(DEFAULT_PERSONAL_SETTINGS)).toBe(false)
  })

  test('the default saves as an empty value, so a later default still reaches the person', () => {
    expect(storedSidebarRowChoices(SIDEBAR_ROW_ACTIONS, defaultActions())).toEqual({})
  })

  test('a person orders the actions and turns one of the new ones on', () => {
    let actions = moveSidebarRowChoice(defaultActions(), 'archive', 'shown', 0)
    actions = moveSidebarRowChoice(actions, 'rename', 'shown', 1)
    expect(actions.shown.slice(0, 3)).toEqual(['archive', 'rename', 'pin'])
    const stored = storedSidebarRowChoices(SIDEBAR_ROW_ACTIONS, actions)
    expect(resolveSidebarRowChoices(SIDEBAR_ROW_ACTIONS, stored)).toEqual(actions)
  })

  test('an action added after a person saved takes its default lane', () => {
    const actions = resolveSidebarRowChoices(SIDEBAR_ROW_ACTIONS, { shown: ['archive', 'pin'], hidden: ['snooze'] })
    expect(actions.shown.slice(0, 2)).toEqual(['archive', 'pin'])
    expect(actions.shown).toContain('wake')
    expect(actions.hidden).toEqual(['snooze', 'rename', 'markUnread', 'stop', 'openBeside', 'fork', 'more'])
  })

  test('a save here keeps an id that a newer client stored', () => {
    const actions = resolveSidebarRowChoices(SIDEBAR_ROW_ACTIONS, { shown: ['futureAction', 'pin'] })
    const moved = moveSidebarRowChoice(actions, 'pin', 'hidden', 0)
    expect(storedSidebarRowChoices(SIDEBAR_ROW_ACTIONS, moved).shown).toContain('futureAction')
  })

  test('a drop counts the gaps with the dragged chip still in its lane', () => {
    const actions = defaultActions()
    // Gap 3 of Shown is after snooze, wake: dropping pin there puts it third.
    expect(dropSidebarRowChoice(actions, 'pin', 'shown', 3).shown.slice(0, 3)).toEqual(['snooze', 'wake', 'pin'])
    expect(dropSidebarRowChoice(actions, 'pin', 'shown', 0)).toBe(actions)
  })

  test('the arrow keys move along a lane and between Shown and Hidden', () => {
    const actions = defaultActions()
    expect(stepSidebarRowChoice(actions, 'pin', 'left')).toBeNull()
    expect(stepSidebarRowChoice(actions, 'pin', 'right')?.shown.slice(0, 2)).toEqual(['snooze', 'pin'])
    expect(stepSidebarRowChoice(actions, 'pin', 'down')?.hidden[0]).toBe('pin')
    expect(stepSidebarRowChoice(actions, 'rename', 'up')?.shown[0]).toBe('rename')
    expect(stepSidebarRowChoice(actions, 'pin', 'up')).toBeNull()
  })

  test('every row reads one object while the stored value is the same', () => {
    expect(sidebarRowActionsOf({ shown: ['pin'] })).toBe(sidebarRowActionsOf({ shown: ['pin'] }))
  })

  test('a row offers Wake instead of Snooze while snoozed, and Reopen instead of Mark done when done', () => {
    const facts: SidebarRowActionFacts = {
      hasTab: true, canPin: true, isPinned: false, canSnooze: true, isSnoozed: false,
      isDone: false, isRunning: false, isUnread: false, canDrive: true,
    }
    const offered = (over: Partial<SidebarRowActionFacts>) =>
      defaultActions().shown.filter((id) => isSidebarRowActionAvailable(id, { ...facts, ...over }))
    expect(offered({})).toEqual(['pin', 'snooze', 'complete', 'archive'])
    expect(offered({ isSnoozed: true })).toEqual(['pin', 'wake', 'complete', 'archive'])
    expect(offered({ isDone: true })).toEqual(['pin', 'reopen', 'archive'])
  })

  test('a read-only share cannot stop, rename, or fork from the row', () => {
    const facts: SidebarRowActionFacts = {
      hasTab: true, canPin: false, isPinned: false, canSnooze: false, isSnoozed: false,
      isDone: false, isRunning: true, isUnread: false, canDrive: false,
    }
    for (const id of ['stop', 'rename', 'fork'] as const) expect(isSidebarRowActionAvailable(id, facts)).toBe(false)
    expect(isSidebarRowActionAvailable('stop', { ...facts, canDrive: true })).toBe(true)
  })

  test('the choices are their own keys, so a host that does not know them keeps the row layout', () => {
    const sent = {
      sidebarRowLayout: { sameHeight: true },
      sidebarRowActions: { shown: ['archive', 'futureAction'], hidden: ['pin'] },
      sidebarTooltipItems: { hidden: ['branch'] },
    }
    const { settings, ignored } = knownPersonalSettings(sent)
    expect(ignored).toEqual([])
    expect(settings).toEqual(sent)
    expect(isSidebarRowCustomized({ ...DEFAULT_PERSONAL_SETTINGS, sidebarTooltipItems: { hidden: ['branch'] } })).toBe(true)
  })

  test('a snoozed or done session states when, and an active one states nothing', () => {
    const now = Date.UTC(2026, 11, 1, 12)
    expect(sessionLifecycleLabel({ lifecycle: 'completed', completedAt: now - 3 * 60_000, snoozedUntil: 0 }, now)).toBe('Done 3m ago')
    expect(sessionLifecycleLabel({ lifecycle: 'snoozed', completedAt: 0, snoozedUntil: now + 3_600_000 }, now)).toStartWith('Snoozed until ')
    expect(sessionLifecycleLabel({ lifecycle: 'active', completedAt: 0, snoozedUntil: 0 }, now)).toBeNull()
  })
})
