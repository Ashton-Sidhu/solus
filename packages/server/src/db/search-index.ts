import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import type { RecordScope } from '../admission/principal'
import { scopeClause } from '../data/scope'
import type { WorkType } from '@solus/contracts/types'
import type { Db } from './database'
import { sanitizeFtsQuery } from './fts'
import { works } from '../data/works/schema'
import { searchMirroredSessions } from './mirrored-session-search'
import type { SearchQuery } from '@solus/contracts/search-query'
import type { SessionSearchReason, SessionSearchTarget } from '@solus/contracts/session-search'


export interface WorkSearchQuery {
  scope: RecordScope
  query: string
  type?: WorkType
  limit: number
}

export const workSearchRowSchema = z.object({
  id: z.string(),
  title: z.string().nullable(),
  type: z.string().nullable(),
  cwd: z.string().nullable(),
  updated_at: z.number(),
  snippet: z.string().nullable(),
})

export type WorkSearchRow = z.infer<typeof workSearchRowSchema>

export interface SessionMatchQuery {
  query: SearchQuery
  metadata?: ReadonlyMap<string, string>
  namesOnly: boolean
  records: SQL
  limit: number
  offset: number
}

export interface SessionMatchPassage {
  position: number
  timestamp: number | null
  content: string
  target: SessionSearchTarget
}

export interface SessionMatchPage {
  sessions: Array<{ sessionId: string; rank: number; reason: SessionSearchReason; passages: SessionMatchPassage[] }>
  total: number
}

export interface SearchIndex {
  searchWorks(db: Db, request: WorkSearchQuery): Promise<WorkSearchRow[]>
  searchSessions(db: Db, request: SessionMatchQuery): Promise<SessionMatchPage>
}

function typeFilter(type: WorkType | undefined): SQL {
  return type ? sql`AND works.type = ${type}` : sql``
}

const fts5SearchIndex: SearchIndex = {
  async searchWorks(db, request) {
    const ftsQuery = sanitizeFtsQuery(request.query)
    if (!ftsQuery) return []
    return workSearchRowSchema.array().parse(await db.all(sql`
      SELECT
        works.id, works.title, works.type, works.cwd, works.updated_at,
        snippet(works_fts, -1, '', '', '…', 64) AS snippet,
        bm25(works_fts, 5.0, 1.0) AS rank
      FROM works_fts
      JOIN works_fts_rows ON works_fts_rows.rowid = works_fts.rowid
      JOIN ${works} ON works.id = works_fts_rows.work_id
      WHERE works_fts MATCH ${ftsQuery} AND works.location IS NULL
        AND ${scopeClause(request.scope, sql`works.organization_id`)}
        ${typeFilter(request.type)}
      ORDER BY rank ASC
      LIMIT ${request.limit}
    `))
  },
  searchSessions: searchMirroredSessions,
}

const tsvectorSearchIndex: SearchIndex = {
  async searchWorks(db, request) {
    const query = request.query.trim()
    if (!query) return []
    return workSearchRowSchema.array().parse(await db.all(sql`
      SELECT
        works.id, works.title, works.type, works.cwd, works.updated_at,
        ts_headline('english', COALESCE(works.content, ''), query, 'StartSel=,StopSel=,MaxWords=64,MinWords=24') AS snippet
      FROM ${works}, websearch_to_tsquery('english', ${query}) AS query
      WHERE works.search @@ query AND works.location IS NULL
        AND ${scopeClause(request.scope, sql`works.organization_id`)}
        ${typeFilter(request.type)}
      ORDER BY ts_rank(works.search, query) DESC, works.updated_at DESC
      LIMIT ${request.limit}
    `))
  },
  searchSessions: searchMirroredSessions,
}

export function searchIndexFor(engine: Db['engine']): SearchIndex {
  return engine === 'postgres' ? tsvectorSearchIndex : fts5SearchIndex
}
