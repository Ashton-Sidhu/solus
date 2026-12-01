import { expect, test } from 'bun:test'
import { readHistoryFind } from '@solus/server/data/sessions/history-find'
import { readCodexHistoryFind } from '@solus/server/execution/agents/codex/codex-history-find'
import type { CodexTurnHistory } from '@solus/server/execution/agents/codex/codex-utils'
import type { SessionLoadMessage } from '@solus/contracts/session-history'

function windowOf<T extends { kind: string }>(result: T | undefined): Extract<T, { kind: 'window' }> {
  if (result?.kind !== 'window') throw new Error('Expected a detached window')
  return result as Extract<T, { kind: 'window' }>
}

test('a deep jump returns a bounded window, then either gap reads exactly the adjacent rows', async () => {
  const source: SessionLoadMessage[] = Array.from({ length: 2048 }, (_, i) => ({
    messageId: String(i), role: i % 4 === 0 ? 'user' : 'assistant', content: `row ${i}`, timestamp: i * 1000,
  }))
  let probes = 0
  const readBelow = async () => {
    probes++
    return { messages: source.slice(1996, 2000) }
  }
  const seek = (request: Parameters<typeof readHistoryFind>[1]) => readHistoryFind('session', request, async () => source, readBelow)
  const jump = windowOf(await seek({ kind: 'jump', target: { entryId: '410' } }))
  const ids = jump.page.messages.map(row => Number(row.messageId))
  expect(ids).toContain(410)
  expect(ids.length).toBeLessThanOrEqual(150)
  expect(ids.at(-1)).toBeLessThan(600)
  expect(jump.window.older).not.toBeNull()
  expect(jump.window.newer).not.toBeNull()

  source.push({ role: 'user', messageId: 'live', content: 'new prompt', timestamp: 3000000 })
  const older = windowOf(await seek({ kind: 'gap', cursor: jump.window.older! }))
  const newer = windowOf(await seek({ kind: 'gap', cursor: jump.window.newer! }))
  expect(Number(older.page.messages.at(-1)?.messageId)).toBe(ids[0] - 1)
  expect(Number(newer.page.messages[0].messageId)).toBe(ids.at(-1)! + 1)
  expect(probes).toBe(1)
})

test('search returns compact literal occurrences and preserves portable idless anchors', async () => {
  const rows: SessionLoadMessage[] = [
    { role: 'assistant', content: 'It’s here. IT’S here.', timestamp: 1000 },
    { role: 'tool', content: 'it\'s here', timestamp: 1500 },
    { role: 'assistant', content: 'it\'s here', timestamp: 3000, parentToolUseId: 'agent' },
    { role: 'user', content: 'it\'s here', timestamp: 5000 },
  ]
  const seek = (request: Parameters<typeof readHistoryFind>[1]) =>
    readHistoryFind('thread', request, async () => rows, async () => ({ messages: rows.slice(0, 3) }))
  const result = await seek({ kind: 'search', text: "IT'S HERE" })
  expect(result).toMatchObject({ kind: 'hits', hits: [{ occurrences: 2, target: { messageId: null, timestamp: 1000 } }] })
  if (result.kind !== 'hits') throw new Error('Expected a match')
  const match = windowOf(await seek({ kind: 'jump', target: result.hits[0].target }))
  expect(match.page.messages.map(row => row.timestamp)).toEqual([1000, 1500, 3000])
  expect(match.window).toEqual({ older: null, newer: null })
})

test('Codex summary lookup only reads full items beside a distant match and beside the requested gap', async () => {
  const turns: CodexTurnHistory[] = Array.from({ length: 1000 }, (_, i) => ({
    id: `t${i}`, itemsView: 'summary', status: 'completed', startedAt: 1700000000 + i,
    items: [{ id: `answer${i}`, type: 'agentMessage', text: `Answer ${i}` }],
  }))
  const itemReads: string[] = []
  const seek = (request: Parameters<typeof readCodexHistoryFind>[1]) => readCodexHistoryFind(
    'thread', request, 't990', turns, async ({ turnId }) => {
      itemReads.push(turnId)
      const turn = turns[Number(turnId.slice(1))]
      return {
        data: [...turn.items!, { id: `work-${turnId}`, type: 'reasoning', summary: ['detail'] }]
          .map(item => ({ turnId, item })),
      }
    },
  )
  expect(await seek({ kind: 'search', text: 'Answer 125' })).toMatchObject({ kind: 'hits', hits: [{ target: { messageId: 'answer125' } }] })
  expect(itemReads).toEqual([])
  const result = windowOf(await seek({ kind: 'jump', target: { entryId: 'answer125' } }))
  expect(result.page.messages.some(row => row.messageId === 'answer125')).toBe(true)
  expect(result.page.messages.some(row => row.content === 'detail')).toBe(true)
  expect(itemReads.sort()).toEqual(['t122', 't123', 't124', 't125', 't126', 't127', 't128'])
  itemReads.length = 0
  const next = windowOf(await seek({ kind: 'gap', cursor: result.window.newer! }))
  expect(next.page.messages.some(row => row.messageId === 'answer129')).toBe(true)
  expect(itemReads.sort()).toEqual(['t129', 't130', 't131', 't132'])
})
