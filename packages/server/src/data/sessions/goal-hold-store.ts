import type { DatabaseSync } from 'node:sqlite'
import type { ThreadGoal } from '@solus/contracts/types'
import { getDb } from '../../db'
import { readStoredThreadGoal } from './claude-goal-store'

const KEY_PREFIX = 'goal-hold:'

/** The goals that Solus paused, by thread. A goal that the person paused is not here. */
export class GoalHoldStore {
  constructor(private readonly database: () => DatabaseSync = getDb) {}

  get(threadId: string): ThreadGoal | null {
    return readStoredThreadGoal(this.database(), `${KEY_PREFIX}${threadId}`, threadId)
  }

  set(goal: ThreadGoal): void {
    this.database()
      .prepare('INSERT INTO kv (key, value) VALUES (?, ?) ON CONFLICT(key) DO UPDATE SET value = excluded.value')
      .run(`${KEY_PREFIX}${goal.threadId}`, JSON.stringify(goal))
  }

  delete(threadId: string): void {
    this.database().prepare('DELETE FROM kv WHERE key = ?').run(`${KEY_PREFIX}${threadId}`)
  }
}
