import { bigint, defineTable, json, text } from '../../db/schema/define-table'

export const activity = defineTable('activity', {
  id: text({ primaryKey: true }),
  organization_id: text({ notNull: true, default: 'local' }),
  subject_kind: text({ notNull: true }),
  subject_id: text({ notNull: true }),
  at: bigint({ notNull: true }),
  turn_id: text(),
  kind: text({ notNull: true }),
  created_by: text({ notNull: true }),
  by: json({ notNull: true }),
  data: json({ notNull: true, default: '{}' }),
}, {
  indexes: [
    { name: 'activity_by_subject', columns: ['subject_kind', 'subject_id', 'at', 'id'] },
  ],
})
