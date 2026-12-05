import { bigint, defineTable, integer, json, text } from '../../db/schema/define-table'

export const personalDocuments = defineTable('personal_documents', {
  organization_id: text({ notNull: true, default: 'local' }),
  person_key: text({ notNull: true }),
  kind: text({ notNull: true }),
  content: json({ notNull: true, default: '{}' }),
  account_revision: integer(),
  updated_at: bigint({ notNull: true }),
}, {
  primaryKey: ['organization_id', 'person_key', 'kind'],
})

export const PERSONAL_DOCUMENT_TABLES = [personalDocuments]
