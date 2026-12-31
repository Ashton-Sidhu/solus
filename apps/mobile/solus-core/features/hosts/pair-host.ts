import type { PairOutcome } from '@solus/client-core/host-catalog'
import { decodePairInput, type HostPreview, type PreviewResult } from './lib/pair-input'

export type PairHostFailure = 'invalid' | 'unreachable' | 'not-solus' | 'other-host' | 'needs-code' | 'failed'

export type PairHostError = Error & { readonly kind: PairHostFailure }

function pairHostError(kind: PairHostFailure, message: string): PairHostError {
  return Object.assign(new Error(message), { name: 'PairHostError', kind })
}

export function isPairHostError(error: unknown): error is PairHostError {
  return error instanceof Error && error.name === 'PairHostError' && 'kind' in error
}

export interface HostPairing {
  preview(url: string): Promise<PreviewResult>
  pair(preview: HostPreview, pairToken: string | undefined, serverLabel: string | undefined, settingsFrom: string | null): Promise<PairOutcome>
  registry: { host(id: string): { hostId: string } | undefined }
}

export interface PairHostRequest {
  address: string
  code: string
  expectedHostId?: string
  discoveredHostId?: string
  /** The host whose settings a new host starts with. */
  settingsFrom: string | null
}

export async function pairHost(app: HostPairing, request: PairHostRequest): Promise<void> {
  const input = decodePairInput(request.address, request.code)
  if (input.kind === 'invalid') throw pairHostError('invalid', input.message)
  try {
    const answer = await app.preview(input.url)
    if (answer.kind === 'unreachable') throw pairHostError('unreachable', answer.error)
    if (answer.kind === 'not-solus') throw pairHostError('not-solus', 'This address is not a Solus host.')
    const { expectedHostId, discoveredHostId } = request
    const expected = expectedHostId ? app.registry.host(expectedHostId)?.hostId ?? expectedHostId : undefined
    if ((expected && expected !== answer.preview.hostId) || (discoveredHostId && discoveredHostId !== answer.preview.hostId)) {
      throw pairHostError('other-host', 'This address belongs to another host.')
    }
    if (!input.pairToken && !answer.preview.trusted) throw pairHostError('needs-code', 'This host requires a pairing code.')
    await app.pair(answer.preview, input.pairToken ?? undefined, undefined, request.settingsFrom)
  } catch (error) {
    if (isPairHostError(error)) throw error
    throw pairHostError('failed', error instanceof Error ? error.message : 'Could not pair this host.')
  }
}
