import { bigint, defineTable, integer, text } from '../../db/schema/define-table'

export const personalResourceState = defineTable('personal_resource_state', {
  organization_id: text({ notNull: true, default: 'local' }),
  resource_kind: text({ notNull: true }),
  resource_id: text({ notNull: true }),
  created_by: text({ notNull: true }),
  settled_at: bigint(),
  archived_at: bigint(),
  snoozed_until: bigint(),
  snooze_note: text(),
  viewed_at: bigint(),
  read_revision: integer({ notNull: true, default: 0 }),
  pinned_at: bigint(),
  pin_order_key: text(),
  active_order_key: text(),
  opened_at: bigint(),
}, {
  primaryKey: ['organization_id', 'resource_kind', 'resource_id', 'created_by'],
  indexes: [
    { name: 'personal_resource_state_by_person', columns: ['created_by', 'resource_kind', 'resource_id'] },
    { name: 'personal_resource_state_snoozed', columns: ['created_by', 'resource_kind', 'snoozed_until'], where: 'snoozed_until IS NOT NULL' },
    { name: 'personal_resource_state_opened', columns: ['organization_id', 'created_by', 'opened_at'], where: 'opened_at IS NOT NULL' },
  ],
})

export const PERSONAL_STATE_TABLES = [personalResourceState]
