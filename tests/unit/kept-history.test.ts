import { afterAll, expect, test } from 'bun:test'
import { mkdtempSync, rmSync } from 'node:fs'
import { tmpdir } from 'node:os'
import { join } from 'node:path'
import { HISTORY_PAGE_ROWS, historyPageMustCut, type SessionLoadMessage } from '@solus/contracts/session-history'
import { KeptHistory } from '@solus/server/execution/agents/kept-history'

const root = mkdtempSync(join(tmpdir(), 'solus-kept-history-'))

afterAll(() => {
  rmSync(root, { recursive: true, force: true })
})

function turnRows(index: number): SessionLoadMessage[] {
  return [
    { role: 'user', content: `Prompt ${index}`, timestamp: index * 1000 + 1 },
    { role: 'assistant', content: `Reply ${index}`, timestamp: index * 1000 + 2 },
  ]
}

test('KeptHistory pages backwards from the tail and reconstructs all turns in chronological order', async () => {
  const history = new KeptHistory(root)
  for (let i = 1; i <= 25; i++) history.append('paged-thread', turnRows(i))

  const page1 = await history.page('paged-thread', 10)
  expect(page1.messages.map((m) => m.content)).toEqual(
    Array.from({ length: 10 }, (_, idx) => [`Prompt ${16 + idx}`, `Reply ${16 + idx}`]).flat(),
  )
  expect(page1.before).not.toBeNull()

  const page2 = await history.page('paged-thread', 10, page1.before!)
  expect(page2.messages.map((m) => m.content)).toEqual(
    Array.from({ length: 10 }, (_, idx) => [`Prompt ${6 + idx}`, `Reply ${6 + idx}`]).flat(),
  )
  expect(page2.before).not.toBeNull()

  const page3 = await history.page('paged-thread', 10, page2.before!)
  expect(page3.messages.map((m) => m.content)).toEqual(
    Array.from({ length: 5 }, (_, idx) => [`Prompt ${1 + idx}`, `Reply ${1 + idx}`]).flat(),
  )
  expect(page3.before).toBeNull()

  expect([...page3.messages, ...page2.messages, ...page1.messages]).toEqual(history.read('paged-thread'))
})

test('KeptHistory applies detached tool updates both within a page and across page boundaries', async () => {
  const history = new KeptHistory(root)
  history.append('detached-thread', [
    { role: 'user', content: 'Start build', timestamp: 100 },
    { role: 'tool', toolId: 'cmd-1', toolName: 'run_command', toolStatus: 'running', content: '', timestamp: 101 },
    { role: 'assistant', content: 'Running in background', timestamp: 102 },
  ])
  for (let i = 2; i <= 5; i++) history.append('detached-thread', turnRows(i))
  // Background command finishes several turns later.
  history.appendToolUpdate('detached-thread', {
    role: 'tool',
    toolId: 'cmd-1',
    toolName: 'run_command',
    toolStatus: 'completed',
    content: 'Build passed',
    timestamp: 101,
  })

  const newest = await history.page('detached-thread', 2)
  expect(newest.before).not.toBeNull()
  const middle = await history.page('detached-thread', 2, newest.before!)
  expect(middle.before).not.toBeNull()
  const oldest = await history.page('detached-thread', 2, middle.before!)
  expect(oldest.before).toBeNull()
  const toolRow = oldest.messages.find((m) => m.toolId === 'cmd-1')
  expect(toolRow).toMatchObject({ toolStatus: 'completed', content: 'Build passed' })
})

test('KeptHistory caches revision-verified pages and invalidates immediately on append', async () => {
  const history = new KeptHistory(root)
  history.append('cached-thread', turnRows(1))
  const first = await history.page('cached-thread', 10, undefined, true)
  const warm = await history.page('cached-thread', 10, undefined, true)
  expect(warm).toEqual(first)
  // Mutating caller's returned row does not corrupt the cached entry.
  warm.messages[0]!.content = 'mutated'
  const secondWarm = await history.page('cached-thread', 10, undefined, true)
  expect(secondWarm.messages[0]!.content).toBe('Prompt 1')

  history.append('cached-thread', turnRows(2))
  const refreshed = await history.page('cached-thread', 10, undefined, true)
  expect(refreshed.messages.map((m) => m.content)).toEqual(['Prompt 1', 'Reply 1', 'Prompt 2', 'Reply 2'])
})

test('KeptHistory splits a huge turn past the hard row cap cleanly across pages', async () => {
  const history = new KeptHistory(root)
  const hugeTurn: SessionLoadMessage[] = [
    { role: 'user', content: 'Huge run', timestamp: 10 },
    ...Array.from({ length: HISTORY_PAGE_ROWS * 4 + 50 }, (_, idx) => ({
      role: 'tool' as const,
      toolId: `t-${idx}`,
      toolName: 'bash',
      toolStatus: 'completed' as const,
      content: `out-${idx}`,
      timestamp: 20 + idx,
    })),
  ]
  history.append('huge-thread', hugeTurn)
  const first = await history.page('huge-thread', 10)
  expect(historyPageMustCut(first.messages.length, 0)).toBe(true)
  expect(first.before).not.toBeNull()
  const second = await history.page('huge-thread', 10, first.before!)
  expect(second.before).toBeNull()
  expect([...second.messages, ...first.messages]).toEqual(hugeTurn)
})
