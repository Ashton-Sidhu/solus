import { describe, expect, test } from 'bun:test'
import { DEFAULT_PERSONAL_SETTINGS, personalSettingsDocumentSchema } from '@solus/contracts/settings'
import {
  DEFAULT_SIDEBAR_ROW_LAYOUT,
  MAX_SIDEBAR_ROW_LINES,
  SIDEBAR_ROW_ITEMS,
  chipInsertionIndex,
  dropSidebarRowToken,
  insertSidebarRowSpacer,
  isDefaultSidebarRowLayout,
  moveSidebarRowToken,
  resolveSidebarRowLayout,
  resolveSidebarRowLines,
  setSidebarRowCompact,
  setSidebarRowLineCount,
  setSidebarRowSameHeight,
  setSidebarRowTokenForm,
  sidebarRowItemForms,
  sidebarRowHeightHint,
  sidebarRowLaneTokens,
  sidebarRowLanes,
  sidebarRowLayoutOf,
  stepSidebarRowToken,
  storedSidebarRowLayout,
  type SidebarRowItemId,
  type SidebarRowLayout,
} from '../../packages/workspace-ui/src/components/session/lib/sidebar-row-layout'
import { clampPreviewWidth } from '../../packages/workspace-ui/src/components/session/lib/sidebar-row-preview'

const ids = (layout: SidebarRowLayout) => ({
  lines: layout.lines.map((tokens) => tokens.map((token) => token.id)),
  hidden: layout.hidden.map((token) => token.id),
})
/** A three-line layout: the default with an empty third line. */
const threeLines = () => setSidebarRowLineCount(DEFAULT_SIDEBAR_ROW_LAYOUT, 3)

const everyItem = () => true

describe('sidebar row layout', () => {
  test('a person with no saved layout keeps the row as it was', () => {
    expect(DEFAULT_PERSONAL_SETTINGS.sidebarRowLayout).toEqual({})
    expect(ids(resolveSidebarRowLayout({}))).toEqual({
      lines: [
        ['projectIcon', 'projectName', 'owner', 'host', 'spacer', 'status'],
        ['title', 'pullRequest', 'startedSessions'],
      ],
      hidden: ['branch', 'provider'],
    })
    // Two lines of 19px, 8px apart, 8px above and below: the 62px card.
    expect(sidebarRowHeightHint(DEFAULT_SIDEBAR_ROW_LAYOUT)).toBe(62)
  })

  test('the default layout saves as empty, so a later default still reaches it', () => {
    expect(storedSidebarRowLayout(DEFAULT_SIDEBAR_ROW_LAYOUT)).toEqual({})
    const moved = moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'host', 1, 0)
    expect(isDefaultSidebarRowLayout(moved)).toBe(false)
    const back = moveSidebarRowToken(moved, 'host', 0, 3)
    expect(storedSidebarRowLayout(back)).toEqual({})
  })

  test('a row of three lines sits tighter than a row of two, and compact rows tighter still', () => {
    // Two lines keep 8px above, below, and between them; compact takes 6px.
    expect(sidebarRowHeightHint(setSidebarRowCompact(DEFAULT_SIDEBAR_ROW_LAYOUT, true))).toBe(56)
    const three = setSidebarRowLineCount(DEFAULT_SIDEBAR_ROW_LAYOUT, 3)
    const kept = setSidebarRowSameHeight(moveSidebarRowToken(three, 'branch', 2, 0), true)
    // Three lines of 19px, 6px apart, 6px above and below.
    expect(sidebarRowHeightHint(kept)).toBe(81)
    // Compact: 4px above and below, 5px between them.
    const compact = setSidebarRowCompact(kept, true)
    expect(sidebarRowHeightHint(compact)).toBe(75)
    // Four lines take the three-line spacing.
    const four = setSidebarRowSameHeight(
      moveSidebarRowToken(moveSidebarRowToken(setSidebarRowLineCount(DEFAULT_SIDEBAR_ROW_LAYOUT, 4), 'branch', 2, 0), 'provider', 3, 0),
      true,
    )
    expect(sidebarRowHeightHint(four)).toBe(6 + 4 * 19 + 3 * 6 + 6)
    expect(sidebarRowHeightHint(setSidebarRowCompact(four, true))).toBe(4 + 4 * 19 + 3 * 5 + 4)
  })

  test('compact is saved and read back, and turning it off saves as empty again', () => {
    const stored = storedSidebarRowLayout(setSidebarRowCompact(DEFAULT_SIDEBAR_ROW_LAYOUT, true))
    expect(stored.compact).toBe(true)
    expect(personalSettingsDocumentSchema.safeParse({ sidebarRowLayout: stored }).success).toBe(true)
    expect(resolveSidebarRowLayout(stored).compact).toBe(true)
    expect(storedSidebarRowLayout(setSidebarRowCompact(resolveSidebarRowLayout(stored), false))).toEqual({})
  })

  test('a saved layout round-trips through the settings schema', () => {
    let layout = moveSidebarRowToken(threeLines(), 'branch', 2, 0)
    layout = setSidebarRowTokenForm(layout, 'title', 'wrap')
    layout = setSidebarRowSameHeight(layout, true)
    const stored = storedSidebarRowLayout(layout)
    expect(personalSettingsDocumentSchema.safeParse({ sidebarRowLayout: stored }).success).toBe(true)
    expect(resolveSidebarRowLayout(stored)).toEqual(layout)
  })

  test('the host can keep its name at every width, and the stored form survives a round trip', () => {
    expect(sidebarRowItemForms('host')).toEqual(['wide', 'full', 'compact'])
    // Only the host has a ladder for its name to step off; the branch keeps two looks.
    expect(sidebarRowItemForms('branch')).not.toContain('full')
    const layout = setSidebarRowTokenForm(DEFAULT_SIDEBAR_ROW_LAYOUT, 'host', 'full')
    const stored = storedSidebarRowLayout(layout)
    expect(stored.lines?.[0]).toContain('host:full')
    expect(personalSettingsDocumentSchema.safeParse({ sidebarRowLayout: stored }).success).toBe(true)
    expect(resolveSidebarRowLayout(stored)).toEqual(layout)
    expect(setSidebarRowTokenForm(DEFAULT_SIDEBAR_ROW_LAYOUT, 'branch', 'full')).toEqual(DEFAULT_SIDEBAR_ROW_LAYOUT)
  })

  test('the preview narrows to the sidebar floor, and fills its card again at full width', () => {
    // A person tries the row at the widths the sidebar takes, never narrower.
    expect(clampPreviewWidth(120, 200, 400)).toBe(200)
    expect(clampPreviewWidth(300.4, 200, 400)).toBe(300)
    // At the card's own width the preview follows the card again, so a resized dialog does not strand it.
    expect(clampPreviewWidth(400, 200, 400)).toBeNull()
    expect(clampPreviewWidth(460, 200, 400)).toBeNull()
  })

  test('the title cannot be hidden', () => {
    expect(moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'title', 'hidden', 0)).toBe(DEFAULT_SIDEBAR_ROW_LAYOUT)
    const onLastLine = moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'title', 1, 0)
    expect(stepSidebarRowToken(onLastLine, 'title', 'down')).toBeNull()
    // A stored layout that hides it anyway puts it back on a line.
    const healed = resolveSidebarRowLayout({ lines: [['projectIcon'], []], hidden: ['title'] })
    expect(healed.hidden.map((token) => token.id)).not.toContain('title')
    expect(healed.lines[1].map((token) => token.id)).toContain('title')
  })

  test('malformed and unknown stored values heal without losing what a newer client knows', () => {
    const layout = resolveSidebarRowLayout({
      lines: [['title:sideways', 'title', 'futureItem:big', 'host:compact'], []],
    })
    // A bad form takes the default form; a repeated item shows once.
    expect(layout.lines[0].map((token) => `${token.id}:${token.form}`).slice(0, 2)).toEqual(['title:truncate', 'host:compact'])
    // Every item it does not name takes its default line.
    for (const item of SIDEBAR_ROW_ITEMS.filter((item) => item.id !== 'spacer')) {
      expect(sidebarRowLanes(layout).some((lane) => sidebarRowLaneTokens(layout, lane).some((token) => token.id === item.id))).toBe(true)
    }
    // The token this client does not know stays stored on its line.
    expect(storedSidebarRowLayout(layout).lines?.[0]).toContain('futureItem:big')
  })

  test('spacers repeat, and a spacer moved to hidden is removed', () => {
    const { layout, key } = insertSidebarRowSpacer(DEFAULT_SIDEBAR_ROW_LAYOUT, 1)
    expect(key).toBe('spacer-1')
    expect(layout.lines[1].at(-1)?.id).toBe('spacer')
    const removed = moveSidebarRowToken(layout, key, 'hidden', 0)
    expect(removed.lines[1].some((token) => token.key === key)).toBe(false)
    expect(removed.hidden.some((token) => token.id === 'spacer')).toBe(false)
  })

  test('keyboard steps move along a line and between lines', () => {
    const left = stepSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'projectName', 'left')
    expect(left?.lines[0].map((token) => token.id).slice(0, 2)).toEqual(['projectName', 'projectIcon'])
    expect(stepSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'projectIcon', 'left')).toBeNull()
    expect(stepSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'projectIcon', 'up')).toBeNull()
    const down = stepSidebarRowToken(threeLines(), 'pullRequest', 'down')
    expect(down?.lines[2].map((token) => token.id)).toEqual(['pullRequest'])
    const hidden = stepSidebarRowToken(down!, 'pullRequest', 'down')
    expect(hidden?.hidden.map((token) => token.id)).toContain('pullRequest')
  })

  test('a drop counts gaps with the dragged chip still on its line', () => {
    // Drag projectIcon (index 0) into the gap after projectName (gap 2): one place right.
    const moved = dropSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'projectIcon', 0, 2)
    expect(moved.lines[0].map((token) => token.id).slice(0, 2)).toEqual(['projectName', 'projectIcon'])
    // The gaps on each side of the chip leave it where it is: the same object,
    // so the preview of a drag over them draws nothing new.
    expect(dropSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'projectIcon', 0, 0)).toBe(DEFAULT_SIDEBAR_ROW_LAYOUT)
    expect(dropSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'projectIcon', 0, 1)).toBe(DEFAULT_SIDEBAR_ROW_LAYOUT)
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
    expect(lines.map((line) => line.line)).toEqual([0, 1])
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
    const layout = moveSidebarRowToken(threeLines(), 'pullRequest', 2, 0)
    const noPr = withContent(['pullRequest'])
    expect(resolveSidebarRowLines(layout, noPr).map((line) => line.line)).toEqual([0, 1])
    expect(resolveSidebarRowLines(layout, everyItem).map((line) => line.line)).toEqual([0, 1, 2])
    const kept = setSidebarRowSameHeight(layout, true)
    expect(resolveSidebarRowLines(kept, noPr).map((line) => line.line)).toEqual([0, 1, 2])
    // Same height reserves the line in the size hint too.
    expect(sidebarRowHeightHint(kept)).toBe(81)
  })

  test('the title moved beside the project gives a one-line row', () => {
    let layout = moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'title', 0, 2)
    layout = moveSidebarRowToken(layout, 'pullRequest', 0, 3)
    layout = moveSidebarRowToken(layout, 'startedSessions', 0, 4)
    expect(resolveSidebarRowLines(layout, everyItem).map((line) => line.line)).toEqual([0])
    expect(sidebarRowHeightHint(layout)).toBe(35)
  })

  test('a hidden status keeps its mark, without its time, at the end of the top line', () => {
    const layout = moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'status', 'hidden', 0)
    expect(layout.hidden.map((token) => token.id)).toContain('status')
    const lines = resolveSidebarRowLines(layout, everyItem)
    const last = lines[0].cells.at(-1)
    expect(last?.token.id).toBe('status')
    expect(last?.endsLine).toBe(true)
    // A shown status is the person's to place, so it does not end the line on its own.
    const shown = resolveSidebarRowLines(DEFAULT_SIDEBAR_ROW_LAYOUT, everyItem)
    expect(shown.flatMap((line) => line.cells).filter((cell) => cell.endsLine)).toEqual([])
    // A top line that folds passes the mark to the first line that shows.
    let folded = setSidebarRowLineCount(layout, 3)
    folded = moveSidebarRowToken(folded, 'pullRequest', 0, 0)
    for (const id of ['projectIcon', 'projectName', 'owner', 'host', 'spacer-0'] as const) folded = moveSidebarRowToken(folded, id, 2, 0)
    const noPr = resolveSidebarRowLines(folded, withContent(['pullRequest']))
    expect(noPr[0].cells.at(-1)?.endsLine).toBe(true)
  })

  test('the provider is hidden by default and shows when placed on a line', () => {
    expect(DEFAULT_SIDEBAR_ROW_LAYOUT.hidden.map((token) => token.id)).toContain('provider')
    const layout = moveSidebarRowToken(DEFAULT_SIDEBAR_ROW_LAYOUT, 'provider', 1, 3)
    expect(resolveSidebarRowLines(layout, everyItem)[1].cells.map((cell) => cell.token.id)).toContain('provider')
    expect(resolveSidebarRowLines(layout, withContent(['provider']))[1].cells.map((cell) => cell.token.id)).not.toContain('provider')
  })

  test('a one-line row puts everything on that line', () => {
    const layout = setSidebarRowLineCount(DEFAULT_SIDEBAR_ROW_LAYOUT, 1)
    expect(resolveSidebarRowLines(layout, everyItem).map((line) => line.line)).toEqual([0])
    expect(sidebarRowHeightHint(layout)).toBe(35)
  })
})

describe('the number of lines in a row', () => {
  test('a person chooses from one to four lines, and each line is a lane', () => {
    expect(MAX_SIDEBAR_ROW_LINES).toBe(4)
    const four = setSidebarRowLineCount(DEFAULT_SIDEBAR_ROW_LAYOUT, 4)
    expect(four.lines).toHaveLength(4)
    expect(sidebarRowLanes(four)).toEqual([0, 1, 2, 3, 'hidden'])
    expect(setSidebarRowLineCount(four, 9).lines).toHaveLength(4)
    expect(setSidebarRowLineCount(four, 0).lines).toHaveLength(1)
    // Items on the fourth line render as a fourth line.
    const fourth = moveSidebarRowToken(four, 'branch', 3, 0)
    expect(resolveSidebarRowLines(fourth, everyItem).map((line) => line.line)).toEqual([0, 1, 3])
  })

  test('fewer lines move the items of the lines that go away onto the last line', () => {
    let layout = setSidebarRowLineCount(DEFAULT_SIDEBAR_ROW_LAYOUT, 3)
    layout = moveSidebarRowToken(layout, 'branch', 2, 0)
    const two = setSidebarRowLineCount(layout, 2)
    expect(ids(two).lines[1]).toEqual(['title', 'pullRequest', 'startedSessions', 'branch'])
    const one = setSidebarRowLineCount(two, 1)
    expect(ids(one).lines[0]).toEqual([
      'projectIcon', 'projectName', 'owner', 'host', 'spacer', 'status',
      'title', 'pullRequest', 'startedSessions', 'branch',
    ])
    // The change hides nothing: only what was hidden before stays hidden.
    expect(ids(one).hidden).toEqual(['provider'])
  })

  test('the line count is saved and read back, and the default count saves as empty', () => {
    const three = setSidebarRowLineCount(DEFAULT_SIDEBAR_ROW_LAYOUT, 3)
    const stored = storedSidebarRowLayout(three)
    expect(stored.lines).toHaveLength(3)
    expect(personalSettingsDocumentSchema.safeParse({ sidebarRowLayout: stored }).success).toBe(true)
    expect(resolveSidebarRowLayout(stored).lines).toHaveLength(3)
    expect(storedSidebarRowLayout(setSidebarRowLineCount(three, 2))).toEqual({})
    // A host refuses more lines than a row can have.
    const five = { lines: [['title'], [], [], [], []] }
    expect(personalSettingsDocumentSchema.safeParse({ sidebarRowLayout: five }).success).toBe(false)
  })

  test('an item a one-line layout does not name joins its one line', () => {
    const layout = resolveSidebarRowLayout({ lines: [['projectIcon', 'status']] })
    expect(layout.lines).toHaveLength(1)
    expect(layout.lines[0].map((token) => token.id)).toContain('title')
    expect(layout.lines[0].map((token) => token.id)).toContain('pullRequest')
  })
})
