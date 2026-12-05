import { z } from 'zod'


export const PERSON_HISTORY_KINDS = ['work', 'app', 'file', 'image'] as const
export type PersonHistoryKind = (typeof PERSON_HISTORY_KINDS)[number]

export const PERSON_HISTORY_LIMIT = 500

export const PERSON_HISTORY_BATCH_LIMIT = 100

const KEY_MAX_LENGTH = 2048

function isPersonHistoryKind(value: string): value is PersonHistoryKind {
  return PERSON_HISTORY_KINDS.some((kind) => kind === value)
}

export function personHistoryKindOf(key: string): PersonHistoryKind | null {
  const kind = key.slice(0, key.indexOf(':'))
  return isPersonHistoryKind(kind) ? kind : null
}

export const personHistoryEntrySchema = z.object({
  key: z.string().min(3).max(KEY_MAX_LENGTH).refine((key) => personHistoryKindOf(key) !== null, 'The key names no history kind.'),
  openedAt: z.number().int().nonnegative(),
})

export type PersonHistoryEntry = z.infer<typeof personHistoryEntrySchema>

export const personHistoryBatchSchema = z.array(personHistoryEntrySchema).max(PERSON_HISTORY_BATCH_LIMIT)
