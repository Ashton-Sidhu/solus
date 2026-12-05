import { bigint, defineTable, json, text } from '../../db/schema/define-table'

export const notifications = defineTable('notifications', {
  id: text({ primaryKey: true }),
  organization_id: text({ notNull: true }),
  user_id: text({ notNull: true }),
  event_id: text({ notNull: true }),
  activity_id: text(),
  kind: text({ notNull: true }),
  resource_key: text({ notNull: true }),
  facts: json({ notNull: true }),
  resource: json({ notNull: true }),
  by: json({ notNull: true }),
  summary: json({ notNull: true }),
  created_at: bigint({ notNull: true }),
  read_at: bigint(),
  archived_at: bigint(),
}, {
  indexes: [
    { name: 'notifications_event', columns: ['organization_id', 'user_id', 'event_id'], unique: true },
    { name: 'notifications_for_user', columns: ['user_id', 'created_at', 'id'] },
    { name: 'notifications_by_resource', columns: ['organization_id', 'resource_key'] },
  ],
})

export const NOTIFICATION_TABLES = [notifications]
