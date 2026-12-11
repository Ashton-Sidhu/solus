
import { z } from 'zod'
import {
  accountHostListPatchRequestSchema,
  accountHostListResponseSchema,
} from './host-list'
import { keysIn } from './keys'

export const ACCOUNT_DOCUMENTS = {
  hosts: {
    response: accountHostListResponseSchema,
    patch: accountHostListPatchRequestSchema,
  },
} as const

export type AccountDocumentName = keyof typeof ACCOUNT_DOCUMENTS
export const accountDocumentNameSchema = z.enum(keysIn(ACCOUNT_DOCUMENTS))

type Spec<N extends AccountDocumentName> = (typeof ACCOUNT_DOCUMENTS)[N]
export type AccountDocumentResponse<N extends AccountDocumentName> = z.infer<Spec<N>['response']>
export type AccountDocumentPatch<N extends AccountDocumentName> = z.input<Spec<N>['patch']>

export type AccountDocumentRequest<N extends AccountDocumentName = AccountDocumentName> =
  | { name: N; method: 'GET' }
  | { name: N; method: 'PATCH'; version: string; body: AccountDocumentPatch<N> }

export type AccountDocumentResult<N extends AccountDocumentName = AccountDocumentName> =
  | { kind: 'ok'; document: AccountDocumentResponse<N> }
  | { kind: 'conflict' }
  | { kind: 'signed-out' }
  | { kind: 'offline' }
  | { kind: 'error'; code: string; message: string | null }

export const accountDocumentRequestSchema = z.object({
  name: accountDocumentNameSchema,
  method: z.enum(['GET', 'PATCH']),
  version: z.string().min(1).optional(),
  body: z.unknown().optional(),
}).transform(({ name, method, version, body }, ctx): AccountDocumentRequest => {
  if (method === 'GET') return { name, method }
  const change = ACCOUNT_DOCUMENTS[name].patch.safeParse(body)
  if (version && change.success) return { name, method, version, body: change.data }
  ctx.addIssue({ code: 'custom', message: 'A change needs a version and a valid body.' })
  return z.NEVER
})
