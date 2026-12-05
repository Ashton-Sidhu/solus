import { bigint, boolean, defineTable, integer, json, text } from '../../db/schema/define-table'

export const webhooks = defineTable('webhooks', {
  id: text({ primaryKey: true }),
  organization_id: text({ notNull: true, default: 'local' }),
  created_by: text({ notNull: true }),
  name: text({ notNull: true }),
  enabled: boolean({ notNull: true, default: true }),
  project: text(),
  verification: json({ notNull: true }),
  replay_key: text(),
  actions: json({ notNull: true }),
  addresses: json(),
  author: json({ notNull: true }),
  copied_url_hash: text(),
  lost_count: integer({ notNull: true, default: 0 }),
  lost_at: bigint(),
  created_at: bigint({ notNull: true }),
  updated_at: bigint({ notNull: true }),
}, {
  indexes: [
    { name: 'webhooks_by_creator', columns: ['organization_id', 'created_by'] },
    { name: 'webhooks_by_project', columns: ['project'] },
  ],
})

export const webhookDeliveries = defineTable('webhook_deliveries', {
  id: text({ primaryKey: true }),
  webhook_id: text({ notNull: true, references: { table: webhooks, column: 'id', onDelete: 'cascade' } }),
  received_at: bigint({ notNull: true }),
  arrived_at: bigint({ notNull: true }),
  source: text({ notNull: true }),
  outcome: text({ notNull: true }),
  reason: text(),
  replay_of: text(),
  request: json({ notNull: true }),
  verification_failure: json(),
  actions: json({ notNull: true, default: '[]' }),
}, {
  indexes: [
    { name: 'webhook_deliveries_by_webhook', columns: ['webhook_id', 'arrived_at', 'id'] },
  ],
})



export const WEBHOOK_TABLES = [webhooks, webhookDeliveries]
