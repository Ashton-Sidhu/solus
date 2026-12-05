
import { z } from 'zod'
import {
  HOST_LIST_PATH,
  accountHostListConflictBodySchema,
  accountHostListPatchRequestSchema,
  accountHostListResponseSchema,
} from './host-list'

export const ACCOUNT_DOCUMENTS = {
  hosts: {
    path: HOST_LIST_PATH,
    response: accountHostListResponseSchema,
    patch: accountHostListPatchRequestSchema,
    conflict: accountHostListConflictBodySchema,
  },
} as const

export type AccountDocumentName = keyof typeof ACCOUNT_DOCUMENTS
export const accountDocumentNameSchema = z.enum(Object.keys(ACCOUNT_DOCUMENTS) as [AccountDocumentName, ...AccountDocumentName[]])

type Spec<N extends AccountDocumentName> = (typeof ACCOUNT_DOCUMENTS)[N]
export type AccountDocumentResponse<N extends AccountDocumentName> = z.infer<Spec<N>['response']>
export type AccountDocumentPatch<N extends AccountDocumentName> = z.input<Spec<N>['patch']>

export type AccountDocumentRequest<N extends AccountDocumentName = AccountDocumentName> =
  | { name: N; method: 'GET' | 'DELETE' }
  | { name: N; method: 'PATCH'; body: AccountDocumentPatch<N> }

export type AccountDocumentResult<N extends AccountDocumentName = AccountDocumentName> =
  | { kind: 'ok'; document: AccountDocumentResponse<N> }
  | { kind: 'conflict'; reason: string; current: AccountDocumentResponse<N> }
  | { kind: 'signed-out' }
  | { kind: 'offline' }
  | { kind: 'error'; code: string; message: string | null }

export function parseAccountDocumentRequest(raw: unknown): AccountDocumentRequest | null {
  const head = z.object({ name: accountDocumentNameSchema, method: z.enum(['GET', 'PATCH', 'DELETE']), body: z.unknown().optional() }).safeParse(raw)
  if (!head.success) return null
  const { name, method } = head.data
  if (method !== 'PATCH') return { name, method }
  const body = ACCOUNT_DOCUMENTS[name].patch.safeParse(head.data.body)
  return body.success ? { name, method, body: body.data } : null
}
