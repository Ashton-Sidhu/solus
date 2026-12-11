import type { SettingsRequestFailure } from '@solus/contracts/host-api'
import { httpClient, type HttpClient } from '../http-request'
import type { WebTokenSession } from '../web-token-session'
import type { ApiFailure } from './api-client'
import { SolusCloudApi } from './generated/cloud-api/client'

const operations = async () => (await import('@solus/contracts/cloud-api/operations')).cloudApiOperations

export const cloudApi = (http: HttpClient): SolusCloudApi => new SolusCloudApi({ http, operations })

export function webCloudApi(origin: string, session: Pick<WebTokenSession, 'accessToken'>, options: { fetch?: typeof fetch; timeoutMs?: number } = {}): SolusCloudApi {
  return cloudApi(httpClient({ ...options, baseUrl: origin, token: (refused) => session.accessToken({ kind: 'account' }, refused) }))
}

export function accountFailure(failure: ApiFailure): SettingsRequestFailure {
  if (failure.kind === 'signed-out' || (failure.kind === 'problem' && failure.status === 401)) return { kind: 'signed-out' }
  if (failure.kind === 'unreachable') return { kind: 'offline' }
  return failure.kind === 'problem'
    ? { kind: 'error', code: failure.code, message: failure.detail }
    : { kind: 'error', code: 'invalid_response', message: null }
}

export type { SolusCloudApi }
export { ApiRequestError, failureError, pages, valueOf, type ApiFailure, type ApiResult } from './api-client'
