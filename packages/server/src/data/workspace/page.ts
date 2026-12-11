import { sql, type SQL } from 'drizzle-orm'
import { z } from 'zod'
import { SolusApiError } from '../../admission/workspace-error'

const cursorSchema = z.strictObject({
  time: z.number().int(),
  id: z.string().max(1024),
  hostId: z.string().max(256).optional(),
  offset: z.number().int().min(0).optional(),
  until: z.number().int().optional(),
})
export type PageCursor = z.infer<typeof cursorSchema>
export interface RecordPage<T> { items: T[]; nextCursor: string | null }

export function readCursor(cursor: string | undefined): PageCursor | undefined {
  if (cursor === undefined) return undefined
  try {
    return cursorSchema.parse(JSON.parse(Buffer.from(cursor, 'base64url').toString('utf8')))
  } catch {
    throw new SolusApiError(400, 'invalid_cursor', 'The cursor is not valid. Start again from the first page.')
  }
}

export function writeCursor(position: PageCursor): string {
  return Buffer.from(JSON.stringify(position)).toString('base64url')
}

export function readOffset(cursor: string | undefined): number {
  return readCursor(cursor)?.offset ?? 0
}

export function offsetPageOf<T>(items: T[], offset: number, count: number, hasMore: boolean): RecordPage<T> {
  return { items, nextCursor: hasMore ? writeCursor({ time: 0, id: '', offset: offset + count }) : null }
}

export function seekClause(time: SQL, id: SQL, after: PageCursor | undefined): SQL {
  return after ? sql`(${time}, ${id}) < (${after.time}, ${after.id})` : sql`1 = 1`
}

export function pageOf<T>(rows: T[], limit: number, positionOf: (item: T) => PageCursor): RecordPage<T> {
  const items = rows.slice(0, limit)
  const last = items.at(-1)
  return { items, nextCursor: last && rows.length > limit ? writeCursor(positionOf(last)) : null }
}
