import type { DatabaseSync } from 'node:sqlite'
import { z } from 'zod'
import { getDb } from '../../db'


const KEY_PREFIX = 'codex-thread-writer:'
const rowSchema = z.object({ value: z.string() })

export class CodexThreadWriters {
  constructor(private readonly database: () => DatabaseSync = getDb) {}

  get(threadId: string): string | null {
    return rowSchema.safeParse(this.database()
      .prepare('SELECT value FROM kv WHERE key = ?')
      .get(KEY_PREFIX + threadId)).data?.value ?? null
  }

  record(threadId: string, seatKey: string): void {
    this.database()
      .prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(KEY_PREFIX + threadId, seatKey)
  }
}
