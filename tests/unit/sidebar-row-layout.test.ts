import { describe, expect, test } from 'bun:test'
import { DEFAULT_PERSONAL_SETTINGS, personalSettingsDocumentSchema } from '@solus/contracts/settings'
import {
  DEFAULT_SIDEBAR_ROW_LAYOUT,
  SIDEBAR_ROW_ITEMS,
  SIDEBAR_ROW_LINES,
  chipInsertionIndex,
  dropSidebarRowToken,
  insertSidebarRowSpacer,
  isDefaultSidebarRowLayout,
  moveSidebarRowToken,
  resolveSidebarRowLayout,
  resolveSidebarRowLines,
  setSidebarRowSameHeight,
  setSidebarRowTokenForm,
  sidebarRowHeightHint,
  sidebarRowLayoutOf,
  stepSidebarRowToken,
  storedSidebarRowLayout,
  type SidebarRowItemId,
  type SidebarRowLayout,
} from '../../packages/workspace-ui/src/components/session/lib/sidebar-row-layout'

const ids = (layout: SidebarRowLayout) =>
  Object.fromEntries(SIDEBAR_ROW_LINES.map((line) => [line, layout[line].map((token) => token.id)]))

const everyItem = () => true

describe('sidebar row layout', () => {
  test('a person with no saved layout keeps the row as it was', () => {
    expect(DEFAULT_PERSONAL_SETTINGS.sidebarRowLayout).toEqual({})
    expect(ids(resolveSidebarRowLayout({}))).toEqual({
      top: ['projectIcon', 'projectName', 'owner', 'host', 'spacer', 'status'],
      middle: ['title', 'pullRequest', 'startedSessions'],
      bottom: [],
      hidden: ['branch', 'provider'],
    })
    // Two lines of 19px, 8px apart, 8px above and below: the 62px card.
    expect(sidebarRowHeightHint(DEFAULT_SIDEBAR_ROW_LAYOUT)).toBe(62)
  })

  test('the default layout saves as empty, so a later default still reaches it', () => {
    expect(storedSidebarRowLayout(DEFAULT_SIDEBAR_ROW_LAYOUT)).toEqual({})
    const moved = moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'host', 'bottom', 0)
    expect(isDefaultSidebarRowLayout(moved)).toBe(false)
    const back = moveSidebarRowToken(moved, 'host', 'top', 3)
    expect(storedSidebarRowLayout(back)).toEqual({})
  })

  test('a saved layout round-trips through the settings schema', () => {
    let layout = moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'branch', 'bottom', 0)
    layout = setSidebarRowTokenForm(layout, 'title', 'wrap')
    layout = setSidebarRowSameHeight(layout, true)
    const stored = storedSidebarRowLayout(layout)
    expect(personalSettingsDocumentSchema.safeParse({ sidebarRowLayout: stored }).success).toBe(true)
    expect(resolveSidebarRowLayout(stored)).toEqual(layout)
  })

  test('the title and the status cannot be hidden', () => {
    expect(moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'title', 'hidden', 0)).toBe(DEFAULT_SIDEBAR_ROW_LAYOUT)
    expect(stepSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'status', 'down')).not.toBeNull()
    const onBottom = moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'status', 'bottom', 0)
    expect(stepSidebarRowToken(onBottom, 'status', 'down')).toBeNull()
    // A stored layout that hides them anyway puts them back on a line.
    const healed = resolveSidebarRowLayout({ top: ['projectIcon'], hidden: ['title', 'status'] })
    expect(healed.hidden.map((token) => token.id)).not.toContain('title')
    expect(healed.hidden.map((token) => token.id)).not.toContain('status')
    expect(healed.middle.map((token) => token.id)).toContain('title')
  })

  test('malformed and unknown stored values heal without losing what a newer client knows', () => {
    const layout = resolveSidebarRowLayout({
      top: ['title:sideways', 'title', 'futureItem:big', 'host:compact'],
      middle: [],
    })
    // A bad form takes the default form; a repeated item shows once.
    expect(layout.top.map((token) => `${token.id}:${token.form}`).slice(0, 2)).toEqual(['title:truncate', 'host:compact'])
    // Every item it does not name takes its default line.
    for (const item of SIDEBAR_ROW_ITEMS.filter((item) => item.id !== 'spacer')) {
      expect(SIDEBAR_ROW_LINES.some((line) => layout[line].some((token) => token.id === item.id))).toBe(true)
    }
    // The token this client does not know stays stored on its line.
    expect(storedSidebarRowLayout(layout).top).toContain('futureItem:big')
  })

  test('spacers repeat, and a spacer moved to hidden is removed', () => {
    const { layout, key } = insertSidebarRowSpacer(DEFAULT_SIDEBAR_ROW_LAYOUT, 'middle')
    expect(key).toBe('spacer-1')
    expect(layout.middle.at(-1)?.id).toBe('spacer')
    const removed = moveSidebarRowToken(layout, key, 'hidden', 0)
    expect(removed.middle.some((token) => token.key === key)).toBe(false)
    expect(removed.hidden.some((token) => token.id === 'spacer')).toBe(false)
  })

  test('keyboard steps move along a line and between lines', () => {
    const left = stepSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'projectName', 'left')
    expect(left?.top.map((token) => token.id).slice(0, 2)).toEqual(['projectName', 'projectIcon'])
    expect(stepSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'projectIcon', 'left')).toBeNull()
    expect(stepSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'projectIcon', 'up')).toBeNull()
    const down = stepSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'pullRequest', 'down')
    expect(down?.bottom.map((token) => token.id)).toEqual(['pullRequest'])
    const hidden = stepSidebarRowToken(down!, 'pullRequest', 'down')
    expect(hidden?.hidden.map((token) => token.id)).toContain('pullRequest')
  })

  test('a drop counts gaps with the dragged chip still on its line', () => {
    // Drag projectIcon (index 0) into the gap after projectName (gap 2): one place right.
    const moved = dropSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'projectIcon', 'top', 2)
    expect(moved.top.map((token) => token.id).slice(0, 2)).toEqual(['projectName', 'projectIcon'])
    // The gaps on each side of the chip leave it where it is.
    expect(dropSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'projectIcon', 'top', 0)).toBe(DEFAULT_SIDEBAR_ROW_LAYOUT)
    expect(dropSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'projectIcon', 'top', 1)).toBe(DEFAULT_SIDEBAR_ROW_LAYOUT)
  })

  test('the insertion gap follows reading order across wrapped chips', () => {
    const chips = [
      { left: 0, right: 40, top: 0, bottom: 20 },
      { left: 50, right: 90, top: 0, bottom: 20 },
      { left: 0, right: 40, top: 30, bottom: 50 },
    ]
    expect(chipInsertionIndex(chips, 5, 10)).toBe(0)
    expect(chipInsertionIndex(chips, 60, 10)).toBe(1)
    expect(chipInsertionIndex(chips, 100, 10)).toBe(2)
    expect(chipInsertionIndex(chips, 30, 40)).toBe(3)
  })

  test('the stored value maps to one layout object, so rows do not redraw on an equal refresh', () => {
    const first = sidebarRowLayoutOf({ sameHeight: true })
    expect(sidebarRowLayoutOf({ sameHeight: true })).toBe(first)
  })
})

describe('the lines of one row', () => {
  const withContent = (missing: SidebarRowItemId[]) => (id: SidebarRowItemId) => !missing.includes(id)

  test('the default row draws its two lines and separates context with a dot', () => {
    const lines = resolveSidebarRowLines(DEFAULT_SIDEBAR_ROW_LAYOUT, everyItem)
    expect(lines.map((line) => line.line)).toEqual(['top', 'middle'])
    const top = lines[0].cells
    expect(top.filter((cell) => cell.separated).map((cell) => cell.token.id)).toEqual(['owner', 'host'])
  })

  test('an item without content is left out, and its dot with it', () => {
    const lines = resolveSidebarRowLines(DEFAULT_SIDEBAR_ROW_LAYOUT, withContent(['owner']))
    const top = lines[0].cells
    expect(top.map((cell) => cell.token.id)).not.toContain('owner')
    expect(top.find((cell) => cell.token.id === 'host')?.separated).toBe(true)
  })

  test('a line with nothing to show folds, unless every line is kept', () => {
    const layout = moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'pullRequest', 'bottom', 0)
    const noPr = withContent(['pullRequest'])
    expect(resolveSidebarRowLines(layout, noPr).map((line) => line.line)).toEqual(['top', 'middle'])
    expect(resolveSidebarRowLines(layout, everyItem).map((line) => line.line)).toEqual(['top', 'middle', 'bottom'])
    const kept = setSidebarRowSameHeight(layout, true)
    expect(resolveSidebarRowLines(kept, noPr).map((line) => line.line)).toEqual(['top', 'middle', 'bottom'])
    // Same height reserves the line in the size hint too.
    expect(sidebarRowHeightHint(kept)).toBe(89)
  })

  test('the title moved beside the project gives a one-line row', () => {
    let layout = moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'title', 'top', 2)
    layout = moveSidebarRowToken(layout, 'pullRequest', 'top', 3)
    layout = moveSidebarRowToken(layout, 'startedSessions', 'top', 4)
    expect(resolveSidebarRowLines(layout, everyItem).map((line) => line.line)).toEqual(['top'])
    expect(sidebarRowHeightHint(layout)).toBe(35)
  })
})
