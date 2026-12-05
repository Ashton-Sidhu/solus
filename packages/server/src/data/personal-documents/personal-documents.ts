import { sql } from 'drizzle-orm'
import { z } from 'zod'
import { PERSONAL_DOCUMENT_KINDS, type PersonalDocumentKind } from '@solus/contracts/settings'
import { afterDatabaseCommit, getDatabase } from '../../db/database'
import { personalDocuments } from './schema'

export interface PersonalDocumentRow {
  personKey: string
  kind: PersonalDocumentKind
  content: string
  accountRevision: number | null
  updatedAt: number
}

const rowSchema = z.object({
  person_key: z.string(),
  kind: z.enum(PERSONAL_DOCUMENT_KINDS),
  content: z.string(),
  account_revision: z.coerce.number().nullable(),
  updated_at: z.coerce.number(),
}).transform((row): PersonalDocumentRow => ({
  personKey: row.person_key,
  kind: row.kind,
  content: row.content,
  accountRevision: row.account_revision,
  updatedAt: row.updated_at,
}))

export interface PersonalDocumentChange {
  scope: string
  personKey: string
  kind: PersonalDocumentKind
}

const changeListeners = new Set<(change: PersonalDocumentChange) => void>()

export function onPersonalDocumentChanged(listener: (change: PersonalDocumentChange) => void): () => void {
  changeListeners.add(listener)
  return () => { changeListeners.delete(listener) }
}

const COLUMNS = sql`person_key, kind, content, account_revision, updated_at`

export async function listPersonalDocuments(scope: string, kind: PersonalDocumentKind): Promise<PersonalDocumentRow[]> {
  return rowSchema.array().parse(await getDatabase().all(sql`
    SELECT ${COLUMNS} FROM ${personalDocuments}
    WHERE organization_id = ${scope} AND kind = ${kind}
  `))
}

export async function readPersonalDocument(scope: string, personKey: string, kind: PersonalDocumentKind): Promise<PersonalDocumentRow | null> {
  const rows = rowSchema.array().parse(await getDatabase().all(sql`
    SELECT ${COLUMNS} FROM ${personalDocuments}
    WHERE organization_id = ${scope} AND person_key = ${personKey} AND kind = ${kind}
  `))
  return rows[0] ?? null
}

export async function writePersonalDocument(scope: string, row: PersonalDocumentRow): Promise<void> {
  await getDatabase().run(sql`
    INSERT INTO ${personalDocuments} (organization_id, person_key, kind, content, account_revision, updated_at)
    VALUES (${scope}, ${row.personKey}, ${row.kind}, ${row.content}, ${row.accountRevision}, ${row.updatedAt})
    ON CONFLICT (organization_id, person_key, kind) DO UPDATE SET
      content = excluded.content,
      account_revision = excluded.account_revision,
      updated_at = excluded.updated_at
  `)
  const change: PersonalDocumentChange = { scope, personKey: row.personKey, kind: row.kind }
  void afterDatabaseCommit(async () => {
    for (const listener of changeListeners) listener(change)
  })
}
