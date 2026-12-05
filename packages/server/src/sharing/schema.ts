import { bigint, defineTable, text } from '../db/schema/define-table'


const ORGANIZATION = text({ notNull: true, default: 'local' })

export const aclEntry = defineTable('acl_entry', {
  id: text({ primaryKey: true }),
  resource_kind: text({ notNull: true }),
  resource_id: text({ notNull: true }),
  subject_kind: text({ notNull: true }),
  subject_id: text({ notNull: true, default: '' }),
  role: text({ notNull: true }),
  link_secret_hash: text(),
  link_secret: text(),
  actions: text(),
  expires_at: bigint(),
  created_by: text({ notNull: true }),
  created_at: bigint({ notNull: true }),
  granted_at: bigint(),
  granted_by_name: text(),
  organization_id: ORGANIZATION,
}, {
  indexes: [
    { name: 'acl_entry_subject', columns: ['resource_kind', 'resource_id', 'subject_kind', 'subject_id'], unique: true },
    { name: 'acl_entry_secret_idx', columns: ['link_secret_hash'], where: 'link_secret_hash IS NOT NULL' },
    { name: 'acl_entry_by_subject', columns: ['subject_kind', 'subject_id', 'resource_kind', 'resource_id'] },
  ],
})

export const SHARING_TABLES = [aclEntry]
