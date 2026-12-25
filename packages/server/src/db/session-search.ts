import { z } from 'zod'
import { SNIPPET_HIT_CLOSE, SNIPPET_HIT_OPEN } from '@solus/contracts/search-snippet'
import type { SessionSearchResult } from '@solus/contracts/types'
import { SearchQuery } from '@solus/contracts/search-query'
import { rankSessions, type SessionLinkReason, type RankedSession, type SessionCandidate, type SessionMessageEvidence as RankingEvidence } from '@solus/contracts/session-search'
import { rowToSession, SESSION_ROW_SPAN, sessionRowSchema } from './session-indexer'
import { getDb } from '.'
import { sessionIdOfThread } from '../data/sessions/session-lineage'
import { ftsExactPhrase } from './fts'

export interface SessionSearchOptions extends SessionSearchPageOptions {
  providers?: string[]
  role?: 'user' | 'assistant'
  sinceTs?: number
  untilTs?: number
  projectRoot?: string
  chats?: boolean
  activeSince?: number
  namesOnly?: boolean
  exactLinks?: ReadonlyMap<string, SessionLinkReason>
  metadata?: ReadonlyMap<string, string>
}

export interface SessionSearchPage {
  results: SessionSearchResult[]
  total: number
}

const nameRowSchema = z.object({
  session_id: z.string(),
  number: z.number().nullable(),
  custom_title: z.string().nullable(),
  branch: z.string().nullable(),
  last_timestamp: z.number().nullable(),
})
const passageRowSchema = z.object({ id: z.number(), session_id: z.string(), uuid: z.string().nullable(), role: z.string(), ts: z.number().nullable(), text: z.string() })
const candidateTextSchema = passageRowSchema.pick({ text: true })

interface WordHits {
  count: number
  newest: Array<{ id: number; user: boolean }>
}
const PASSAGES_PER_SESSION = 3

const MAX_PAGE = 50

function phraseTerm(words: readonly string[]): string {
  const phrase = ftsExactPhrase(words)
  return /^\d+$/.test(words.at(-1) ?? '') ? phrase : `${phrase}*`
}

function messageHits(db: ReturnType<typeof getDb>, term: string, options: SessionSearchOptions, exactQuery?: SearchQuery): Map<number, WordHits> {
  const filters: string[] = []
  const params: Array<string | number> = [term]
  if (options.role) { filters.push('m.role = ?'); params.push(options.role) }
  if (options.sinceTs !== undefined) { filters.push('m.ts >= ?'); params.push(options.sinceTs) }
  if (options.untilTs !== undefined) { filters.push('m.ts <= ?'); params.push(options.untilTs) }
  // SQLite's own choice between this index and the table changes with the message count. INDEXED BY fails if
  // the index is missing, so a migration that drops or renames it must change this query too.
  const rows = db.prepare(`
        SELECT m.id, m.role${exactQuery ? ', m.text' : ''} FROM session_fts
        JOIN session_messages m INDEXED BY session_messages_role ON m.id = session_fts.rowid
        WHERE session_fts MATCH ?${filters.length ? ` AND ${filters.join(' AND ')}` : ''}
      `).iterate(...params)
  const hits = new Map<number, WordHits>()
  for (const row of rows) {
    if (exactQuery && !exactQuery.holdsEveryWord(candidateTextSchema.parse(row).text)) continue
    const id = Number(row.id)
    const passage = { id, user: row.role === 'user' }
    const number = Math.floor(id / SESSION_ROW_SPAN)
    const held = hits.get(number)
    if (!held) {
      hits.set(number, { count: 1, newest: [passage] })
      continue
    }
    held.count += 1
    const { newest } = held
    if (newest.length < PASSAGES_PER_SESSION || comparePassages(passage, newest.at(-1)!) < 0) {
      newest.push(passage)
      newest.sort(comparePassages)
      if (newest.length > PASSAGES_PER_SESSION) newest.pop()
    }
  }
  return hits
}

function comparePassages(a: WordHits['newest'][number], b: WordHits['newest'][number]): number {
  return Number(b.user) - Number(a.user) || b.id - a.id
}

export function searchSessionIndex(text: string, options: SessionSearchOptions = {}): SessionSearchPage {
  return pageSessionMatches(matchSessionIndex(text, options), options)
}

export interface SessionSearchMatch {
  query: SearchQuery
  matched: RankedSession<IndexedCandidate>[]
  evidence: SessionMessageEvidence | null
}

export interface SessionSearchPageOptions {
  sessionIds?: ReadonlySet<string>
  viewedAt?: ReadonlyMap<string, number>
  now?: number
  limit?: number
  offset?: number
}

export function matchSessionIndex(text: string, options: SessionSearchOptions = {}): SessionSearchMatch {
  const query = new SearchQuery(text)
  if (query.isEmpty) return { query, matched: [], evidence: null }
  const db = getDb()
  const candidates: IndexedCandidate[] = sessionsInScope(db, options).map(row => {
    const sessionId = sessionIdOfThread(row.session_id)
    return { row, sessionId, title: row.custom_title, branch: row.branch, exactLink: options.exactLinks?.get(sessionId), pullRequest: options.metadata?.get(sessionId), lastActivity: row.last_timestamp ?? 0 }
  })
  const hits = queryHits(db, query, options)
  const has = (map: Map<number, WordHits> | null, number: number | null) => number !== null && !!map?.has(number)
  const evidence: SessionMessageEvidence | null = options.namesOnly ? null : {
    counts: ({ row }) => hits.perWord.map(wordHits => row.number === null ? 0 : wordHits.get(row.number)?.count ?? 0),
    together: ({ row }) => has(hits.together, row.number),
    phrase: ({ row }) => has(hits.phrase, row.number),
    user: ({ row: { number } }) => {
      if (number === null) return false
      const best = hits.phrase?.get(number) ?? hits.together?.get(number)
      return best ? best.newest[0]?.user === true : hits.perWord.some(word => word.get(number)?.newest[0]?.user === true)
    },
    passageIds: ({ row }) => passageIdsOf(row.number, hits),
  }
  return { query, matched: rankSessions(query, candidates, evidence, options.now ?? Date.now()), evidence }
}

export function pageSessionMatches(match: SessionSearchMatch, options: SessionSearchPageOptions = {}): SessionSearchPage {
  const limit = Math.min(MAX_PAGE, Math.max(1, Math.trunc(options.limit ?? MAX_PAGE)))
  const offset = Math.max(0, Math.trunc(options.offset ?? 0))
  const readable = match.matched.flatMap(({ candidate }) => {
    if (options.sessionIds && !options.sessionIds.has(candidate.sessionId)) return []
    return [{ ...candidate, viewedAt: options.viewedAt?.get(candidate.sessionId) }]
  })
  const ranked = rankSessions(match.query, readable, match.evidence, options.now ?? Date.now())
  const page = ranked.slice(offset, offset + limit).map((session) => ({ ...session, passageIds: match.evidence?.passageIds(session.candidate) ?? [] }))
  return { results: pageResults(getDb(), page, match.query), total: ranked.length }
}

interface IndexedCandidate extends SessionCandidate { row: z.infer<typeof nameRowSchema> }

interface SessionMessageEvidence extends RankingEvidence<IndexedCandidate> {
  passageIds: (candidate: IndexedCandidate) => number[]
}

function sessionsInScope(db: ReturnType<typeof getDb>, options: SessionSearchOptions): z.infer<typeof nameRowSchema>[] {
  const scope = ['s.parent_session_id IS NULL', 's.delegation_exchange_id IS NULL']
  const params: Array<string | number> = []
  if (options.projectRoot) { scope.push('s.project_root = ?'); params.push(options.projectRoot) }
  if (options.chats) scope.push("s.place = 'chat'")
  const providers = options.providers?.map((provider) => provider === 'claude-code' ? 'claude' : provider)
  if (providers?.length) { scope.push(`s.provider IN (${providers.map(() => '?').join(', ')})`); params.push(...providers) }
  if (options.activeSince !== undefined) { scope.push('s.last_timestamp >= ?'); params.push(options.activeSince) }
  return nameRowSchema.array().parse(db.prepare(`
    SELECT s.session_id, k.number, s.custom_title, s.branch, s.last_timestamp
    FROM transcript_index s LEFT JOIN session_keys k ON k.session_id = s.session_id
    WHERE ${scope.join(' AND ')}
  `).all(...params))
}

interface QueryHits {
  perWord: Map<number, WordHits>[]
  together: Map<number, WordHits> | null
  phrase: Map<number, WordHits> | null
}

function queryHits(db: ReturnType<typeof getDb>, query: SearchQuery, options: SessionSearchOptions): QueryHits {
  if (options.namesOnly) return { perWord: [], together: null, phrase: null }
  const { required, words } = query
  if (query.exactPhrase) {
    const phrase = messageHits(db, ftsExactPhrase(words), options, query)
    return { perWord: [phrase], together: phrase, phrase }
  }
  return {
    perWord: required.map((word) => messageHits(db, phraseTerm([word]), options)),
    together: required.length > 1 ? messageHits(db, required.map((word) => phraseTerm([word])).join(' '), options) : null,
    phrase: words.length > 1 ? messageHits(db, phraseTerm(words), options) : null,
  }
}

function passageIdsOf(number: number | null, hits: QueryHits): number[] {
  if (number === null) return []
  const byRarity = hits.perWord
    .map(wordHits => ({ newest: wordHits.get(number)?.newest ?? [], count: wordHits.size }))
    .sort((a, b) => a.count - b.count)
  return [...new Set([
    ...hits.phrase?.get(number)?.newest ?? [],
    ...hits.together?.get(number)?.newest ?? [],
    ...byRarity.flatMap(({ newest }) => newest),
  ].map(passage => passage.id))].slice(0, PASSAGES_PER_SESSION)
}

function pageResults(
  db: ReturnType<typeof getDb>,
  page: ReadonlyArray<RankedSession<IndexedCandidate> & { passageIds: number[] }>,
  query: SearchQuery,
): SessionSearchResult[] {
  if (!page.length) return []
  const sessionIds = page.map(({ candidate }) => candidate.row.session_id)
  const rows = new Map(sessionRowSchema.array().parse(db.prepare(`
    SELECT
      session_id, provider, cwd, project_path, is_worktree, slug, first_message, custom_title,
      last_timestamp, size, model, reasoning_effort, project_root, branch, parent_session_id, root_session_id,
      delegation_exchange_id, delegation_depth, delegation_created_at
    FROM transcript_index
    WHERE session_id IN (${sessionIds.map(() => '?').join(', ')})
  `).all(...sessionIds)).map((row) => [row.session_id, row]))
  const passageIds = page.flatMap(({ passageIds }) => passageIds)
  const passages = new Map(passageIds.length
    ? passageRowSchema.array().parse(db.prepare(`
        SELECT id, session_id, uuid, role, ts, text FROM session_messages WHERE id IN (${passageIds.map(() => '?').join(', ')})
      `).all(...passageIds)).map((row) => [row.id, row])
    : [])
  const results: SessionSearchResult[] = []
  for (const { candidate: { row }, score, name, passageIds } of page) {
    const session = rows.get(row.session_id)
    if (!session) continue
    const hits = passageIds.flatMap((id) => {
      const passage = passages.get(id)
      return passage ? [{
        snippet: query.passage(passage.text, SNIPPET_HIT_OPEN, SNIPPET_HIT_CLOSE),
        ts: passage.ts ?? 0,
        messageId: passage.id,
        rank: -score,
        target: { sourceSessionId: passage.session_id, messageId: passage.uuid, role: passage.role, timestamp: passage.ts ?? 0, text: passage.text.slice(0, 256) },
      }] : []
    })
    const [best = { snippet: '', ts: row.last_timestamp ?? 0, messageId: -1, rank: -score }, ...others] = hits
    results.push({ session: rowToSession(session), ...best, reason: name?.reason ?? { field: 'messages', text: '' }, additionalMatches: others })
  }
  return results
}
