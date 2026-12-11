import type { AccountDocumentRequest, AccountDocumentResult } from '@solus/contracts/account-documents'
import { accountFailure, type SolusCloudApi } from './sdk/cloud-api'

export type AccountDocumentCall = (request: AccountDocumentRequest) => Promise<AccountDocumentResult>

export function accountDocumentCall(cloud: SolusCloudApi): AccountDocumentCall {
  return async (request) => {
    const result = request.method === 'GET' ? await cloud.getHostList() : await cloud.updateHostList({ version: request.version, body: request.body })
    if (result.kind === 'ok') return { kind: 'ok', document: result.value }
    return result.kind === 'problem' && result.status === 412 ? { kind: 'conflict' } : accountFailure(result)
  }
}
