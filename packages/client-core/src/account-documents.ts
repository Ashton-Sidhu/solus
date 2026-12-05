import {
  ACCOUNT_DOCUMENTS,
  type AccountDocumentName,
  type AccountDocumentRequest,
  type AccountDocumentResponse,
  type AccountDocumentResult,
} from '@solus/contracts/account-documents'
import { uplinkErrorBodySchema } from '@solus/contracts/uplink'
import type { WebTokenSession } from './web-token-session'


export interface AccountDocumentHttp {
  method: 'GET' | 'PATCH' | 'DELETE'
  path: string
  body?: unknown
}

export type AccountDocumentSend = (request: AccountDocumentHttp) => Promise<Response | null | 'signed-out'>

export type AccountDocumentCall = <N extends AccountDocumentName>(request: AccountDocumentRequest<N>) => Promise<AccountDocumentResult<N>>

export function accountDocumentCall(send: AccountDocumentSend): AccountDocumentCall {
  return async <N extends AccountDocumentName>(request: AccountDocumentRequest<N>): Promise<AccountDocumentResult<N>> => {
    const spec = ACCOUNT_DOCUMENTS[request.name]
    const response = await send({ method: request.method, path: spec.path, body: request.method === 'PATCH' ? request.body : undefined })
    if (response === 'signed-out') return { kind: 'signed-out' }
    if (!response) return { kind: 'offline' }
    const body: unknown = await response.json().catch(() => null)
    if (response.status === 401) return { kind: 'signed-out' }
    if (response.status === 409) {
      const conflict = spec.conflict.safeParse(body)
      return conflict.success ? { kind: 'conflict', reason: conflict.data.error, current: conflict.data.current as AccountDocumentResponse<N> } : { kind: 'error', code: 'invalid_response', message: null }
    }
    if (!response.ok) {
      const refused = uplinkErrorBodySchema.safeParse(body)
      return { kind: 'error', code: refused.success ? refused.data.error : `http_${response.status}`, message: refused.success ? refused.data.message ?? null : null }
    }
    const document = spec.response.safeParse(body)
    return document.success ? { kind: 'ok', document: document.data as AccountDocumentResponse<N> } : { kind: 'error', code: 'invalid_response', message: null }
  }
}

export function webAccountDocumentSend(origin: string, session: Pick<WebTokenSession, 'accessToken'>, fetchImpl: typeof fetch = fetch): AccountDocumentSend {
  return async (request) => {
    const token = await session.accessToken({ kind: 'account' })
    if (!token) return 'signed-out'
    const headers = new Headers({ accept: 'application/json', authorization: `Bearer ${token}` })
    if (request.body !== undefined) headers.set('content-type', 'application/json')
    try {
      return await fetchImpl(`${origin}${request.path}`, {
        method: request.method,
        credentials: 'omit',
        headers,
        body: request.body !== undefined ? JSON.stringify(request.body) : undefined,
        signal: AbortSignal.timeout(15_000),
      })
    } catch {
      return null
    }
  }
}
