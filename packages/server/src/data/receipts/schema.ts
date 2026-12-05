import { bigint, defineTable, text } from '../../db/schema/define-table'

export const operationReceipts = defineTable('operation_receipts', {
  scope: text({ notNull: true }),
  namespace: text({ notNull: true }),
  key: text({ notNull: true }),
  request_hash: text(),
  result_id: text(),
  expires_at: bigint(),
}, {
  primaryKey: ['scope', 'namespace', 'key'],
  indexes: [
    { name: 'operation_receipts_expiry', columns: ['expires_at', 'scope', 'namespace', 'key'], where: 'expires_at IS NOT NULL' },
  ],
})

export const RECEIPT_TABLES = [operationReceipts]
