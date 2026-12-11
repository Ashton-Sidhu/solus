import { solusApiOperations } from '@solus/contracts/solus-api/operations'
import { solusApiMethodSchema, type SolusApiRequest, type SolusApiResponse } from '@solus/contracts/solus-api/request'
import type { HttpClient } from '../http-request'
import { ApiRequestError } from './api-client'
import { SolusApi } from './generated/solus-api/client'

const operations = async () => solusApiOperations

export const solusApi = (http: HttpClient): SolusApi => new SolusApi({ http, operations })

export interface SolusApiSocket {
  contextKey(): string
  send(request: SolusApiRequest): Promise<SolusApiResponse>
}

export function solusApiOverSocket(socket: SolusApiSocket): SolusApi {
  return solusApi({
    async request(path, init = {}) {
      init.signal?.throwIfAborted()
      const context = socket.contextKey()
      const headers = new Headers(init.headers)
      const answer = await socket.send({
        method: solusApiMethodSchema.parse(init.method),
        path: path.replace(/^\/v1/, ''),
        ifMatch: headers.get('If-Match') ?? undefined,
        ifNoneMatch: headers.get('If-None-Match') ?? undefined,
        idempotencyKey: headers.get('Idempotency-Key') ?? undefined,
        body: init.body === undefined ? undefined : JSON.stringify(init.body),
      })
      init.signal?.throwIfAborted()
      if (socket.contextKey() !== context) throw new ApiRequestError(409, 'context_changed', 'The active organization or host changed. Read the current workspace again.')
      const answerHeaders = new Headers()
      if (answer.etag) answerHeaders.set('ETag', answer.etag)
      if (answer.retryAfter) answerHeaders.set('Retry-After', answer.retryAfter)
      return { kind: 'response', response: new Response(answer.body || null, { status: answer.status, headers: answerHeaders }) }
    },
  })
}

export type { SolusApi }
export { ApiRequestError, failureError, pages, type ApiFailure, type ApiResult, type EntityTag } from './api-client'
