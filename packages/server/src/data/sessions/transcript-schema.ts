import { bigint, defineTable, integer, json, text } from '../../db/schema/define-table'

export const sessionTranscripts = defineTable('session_transcripts', {
  organization_id: text({ notNull: true, default: 'local' }),
  session_id: text({ notNull: true }),
  position: integer({ notNull: true }),
  runner_host_id: text({ notNull: true }),
  message: json({ notNull: true }),
  search_text: text({ notNull: true, default: '' }),
  updated_at: bigint({ notNull: true }),
}, {
  primaryKey: ['session_id', 'position', 'organization_id'],
  indexes: [{ name: 'session_transcripts_search_pending', columns: ['session_id'], where: "search_text = ''" }],
})

export const sessionTurnDiffs = defineTable('session_turn_diffs', {
  organization_id: text({ notNull: true }),
  session_id: text({ notNull: true }),
  turn_index: integer({ notNull: true }),
  runner_host_id: text({ notNull: true }),
  ended_at: bigint({ notNull: true }),
  files_changed: integer({ notNull: true }),
  additions: integer({ notNull: true }),
  deletions: integer({ notNull: true }),
  patch: text(),
  updated_at: bigint({ notNull: true }),
}, {
  primaryKey: ['session_id', 'turn_index', 'organization_id'],
})
