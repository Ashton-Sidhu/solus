import { z } from 'zod'
import { normalizeServerUrl, parsePairLink, urlHost } from '@solus/client-core/pairing'
import { failureText, unreachableCause, type UnreachableCause } from '@solus/client-core/host-unreachable'
import type { HostOperatingSystem } from '@solus/contracts/types'

export type PairInput =
  | { kind: 'link'; url: string; pairToken: string }
  | { kind: 'address'; url: string; pairToken: string | null }
  | { kind: 'invalid'; message: string }

export function decodePairInput(address: string, code = ''): PairInput {
  const trimmed = address.trim()
  if (!trimmed) return { kind: 'invalid', message: 'Enter the host address or scan its pairing code.' }
  const link = parsePairLink(trimmed)
  if (link) return { kind: 'link', url: link.url, pairToken: link.pairToken }
  if (/^[a-z][a-z0-9+.-]*:\/\//i.test(trimmed) && !/^https?:\/\//i.test(trimmed)) {
    return { kind: 'invalid', message: 'This is not a Solus pairing code.' }
  }
  const url = normalizeServerUrl(trimmed)
  try {
    new URL(url)
  } catch {
    return { kind: 'invalid', message: 'This address is not valid.' }
  }
  const pairToken = code.trim()
  return { kind: 'address', url, pairToken: pairToken || null }
}


export interface HostPreview {
  url: string
  host: string
  name: string
  hostId: string
  os?: HostOperatingSystem
  trusted: boolean
  onTailnet?: boolean
}

const healthSchema = z.object({
  ok: z.literal(true),
  hostId: z.string().min(1),
  name: z.string().min(1),
  os: z.enum(['macos', 'windows', 'linux']).optional().catch(undefined),
  requireAuth: z.boolean().optional().catch(undefined),
})

export type PreviewResult =
  | { kind: 'found'; preview: HostPreview }
  | { kind: 'not-solus' }
  | { kind: 'unreachable'; cause: UnreachableCause; error: string }

export async function previewHost(fetchImpl: typeof fetch, url: string, timeoutMs = 5_000): Promise<PreviewResult> {
  const signal = AbortSignal.timeout(timeoutMs)
  let response: Response
  try {
    response = await fetchImpl(`${url}/health`, { signal })
  } catch (failure) {
    const error = failure instanceof Error ? failure : new Error(String(failure))
    return { kind: 'unreachable', cause: unreachableCause(error, signal.aborted), error: failureText(error) }
  }
  if (!response.ok) return { kind: 'not-solus' }
  const body = healthSchema.safeParse(await response.json().catch(() => null))
  if (!body.success) return { kind: 'not-solus' }
  return {
    kind: 'found',
    preview: { url, host: urlHost(url), name: body.data.name, hostId: body.data.hostId, os: body.data.os, trusted: body.data.requireAuth === false },
  }
}



