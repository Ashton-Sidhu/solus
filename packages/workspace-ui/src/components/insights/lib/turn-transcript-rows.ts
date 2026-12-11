import type { MetricsSpan } from '@solus/contracts/observability-types'
import { startsHistoryTurn, type HistoryFindHit, type HistoryFindRequest, type SessionHistoryPage, type WireSessionLoadMessage } from '@solus/contracts/session-history'

const START_TOLERANCE_MS = 120_000
const MAX_FOLLOWED_PAGES = 20
const SEARCH_CHARS = 200

export type ReadTranscriptPage = (request: { before?: string; find?: HistoryFindRequest }) => Promise<SessionHistoryPage>

function plain(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

function turnStart(rows: WireSessionLoadMessage[], root: MetricsSpan): number {
  const prompt = plain(root.attrs.prompt ?? '').slice(0, SEARCH_CHARS)
  let best = -1
  let bestDistance = Infinity
  rows.forEach((row, index) => {
    if (!startsHistoryTurn(row)) return
    const away = Math.abs(row.timestamp - root.startedAt)
    if (away > START_TOLERANCE_MS) return
    const matches = prompt !== '' && plain(row.content).includes(prompt)
    const distance = matches ? away : away + START_TOLERANCE_MS
    if (distance < bestDistance) {
      best = index
      bestDistance = distance
    }
  })
  return best
}

function turnEnd(rows: WireSessionLoadMessage[], start: number, root: MetricsSpan): number {
  if (root.endedAt == null) return -1
  const endedAt = root.endedAt
  return rows.findIndex((row, index) => index > start && startsHistoryTurn(row) && row.timestamp >= endedAt)
}

function searchText(root: MetricsSpan): string {
  const prompt = root.attrs.prompt ?? ''
  return prompt.split('\n').find((line) => line.trim().length > 0)?.trim().slice(0, SEARCH_CHARS) ?? ''
}

function nearestHit(hits: HistoryFindHit[] | undefined, at: number): HistoryFindHit | null {
  const nearest = (hits ?? []).reduce<HistoryFindHit | null>(
    (best, hit) => (best && Math.abs(best.target.timestamp - at) <= Math.abs(hit.target.timestamp - at) ? best : hit),
    null,
  )
  return nearest && Math.abs(nearest.target.timestamp - at) <= START_TOLERANCE_MS ? nearest : null
}

export async function readTurnRows(read: ReadTranscriptPage, root: MetricsSpan): Promise<WireSessionLoadMessage[] | null> {
  const newest = await read({})
  const startInNewest = turnStart(newest.messages, root)
  if (startInNewest >= 0) {
    const end = turnEnd(newest.messages, startInNewest, root)
    return newest.messages.slice(startInNewest, end < 0 ? undefined : end)
  }
  const text = searchText(root)
  if (!newest.before || !text) return null
  const before = newest.before
  const hit = nearestHit((await read({ before, find: { kind: 'search', text } })).findHits, root.startedAt)
  if (!hit) return null
  let page = await read({ before, find: { kind: 'jump', target: hit.target } })
  let rows = page.messages
  const start = turnStart(rows, root)
  if (start < 0) return null
  let end = turnEnd(rows, start, root)
  for (let followed = 0; end < 0 && page.findWindow?.newer && followed < MAX_FOLLOWED_PAGES; followed++) {
    page = await read({ before, find: { kind: 'gap', cursor: page.findWindow.newer } })
    rows = rows.concat(page.messages)
    end = turnEnd(rows, start, root)
  }
  if (end < 0 && !page.findWindow?.newer) {
    rows = rows.concat(newest.messages)
    end = turnEnd(rows, start, root)
  }
  return rows.slice(start, end < 0 ? undefined : end)
}
