import type { SQL } from 'drizzle-orm'
import { getDatabase } from '../../db/database'
import { searchIndexFor } from '../../db/search-index'
import { createLogger } from '../../logger'
import type { WorkType } from '@solus/contracts/types'

const log = createLogger('folio', 'work-search.ts')


export type { WorkType }

export interface WorkSearchHit {
  id: string
  title: string
  type: WorkType
  cwd: string
  updatedAt: string
  snippet: string
}

function workType(value: string | null | undefined): WorkType {
  return value === 'slides' || value === 'artifact' ? value : 'doc'
}

function oneLine(text: string): string {
  return text.replace(/\s+/g, ' ').trim()
}

export async function searchWorks(
  visible: SQL,
  query: string,
  opts: { type?: WorkType; limit: number; offset: number },
): Promise<WorkSearchHit[]> {
  const db = getDatabase()
  try {
    const rows = await searchIndexFor(db.engine).searchWorks(db, {
      visible,
      query,
      type: opts.type,
      limit: opts.limit,
      offset: opts.offset,
    })
    return rows.map((row) => ({
      id: row.id,
      title: row.title ?? '',
      type: workType(row.type),
      cwd: row.cwd ?? '~',
      updatedAt: new Date(row.updated_at).toISOString(),
      snippet: oneLine(row.snippet ?? ''),
    }))
  } catch (err: any) {
    log.error('work_search_failed', { error: err instanceof Error ? err.message : String(err) })
    return []
  }
}
