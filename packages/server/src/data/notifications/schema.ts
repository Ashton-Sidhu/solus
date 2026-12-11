import { bigint, boolean, defineTable, json, text } from '../../db/schema/define-table'

export const notifications = defineTable('notifications', {
  id: text({ primaryKey: true }),
  organization_id: text({ notNull: true }),
  user_id: text({ notNull: true }),
  subject_key: text({ notNull: true }),
  subject: json({ notNull: true }),
  title: text({ notNull: true }),
  event_id: text({ notNull: true }),
  kind: text({ notNull: true }),
  facts: json({ notNull: true }),
  by: json({ notNull: true }),
  text: text(),
  asks: boolean({ notNull: true }),
  created_at: bigint({ notNull: true }),
  read_at: bigint(),
  done_at: bigint(),
  resolved_at: bigint(),
}, {
  indexes: [
    { name: 'notifications_event', columns: ['organization_id', 'user_id', 'event_id'], unique: true },
    { name: 'notifications_for_user', columns: ['user_id', 'created_at', 'id'] },
    { name: 'notifications_by_subject', columns: ['organization_id', 'subject_key', 'user_id', 'created_at', 'id'] },
  ],
})

export const NOTIFICATION_TABLES = [notifications]
