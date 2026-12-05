import { z } from 'zod'
import { healthProofSchema, type HealthProof } from '@solus/contracts/host-identity'
import type { HostOperatingSystem } from '@solus/contracts/types'
import { httpClient } from './http-request'


export interface HostHealth {
  ok: boolean
  installationId: string
  name: string
  os?: HostOperatingSystem
  proof?: HealthProof
}



const hostHealthSchema = z.object({
  ok: z.literal(true),
  installationId: z.string().min(1),
  name: z.string().catch(''),
  os: z.enum(['macos', 'windows', 'linux']).optional().catch(undefined),
  proof: healthProofSchema.optional().catch(undefined),
})

export async function readHostHealth(fetchImpl: typeof fetch, url: string, signal: AbortSignal, nonce?: string): Promise<HostHealth | null> {
  try {
    const response = await fetchImpl(nonce ? `${url}/health?nonce=${encodeURIComponent(nonce)}` : `${url}/health`, { signal })
    if (!response.ok) return null
    const health = hostHealthSchema.safeParse(await response.json())
    return health.success ? health.data : null
  } catch {
    return null
  }
}

export type HostSessionRefresh = { result: 'refreshed'; sessionToken: string } | { result: 'unauthorized' | 'unavailable' }

const sessionRefreshSchema = z.object({ sessionToken: z.string().min(1) })

export async function refreshHostSession(fetchImpl: typeof fetch, url: string, sessionToken: string, timeoutMs: number): Promise<HostSessionRefresh> {
  const host = httpClient({ baseUrl: url, token: async () => sessionToken, timeoutMs, fetch: fetchImpl })
  const result = await host.request('/auth/refresh', { method: 'POST' })
  if (result.kind !== 'response') return { result: 'unavailable' }
  if (result.response.status === 401) return { result: 'unauthorized' }
  if (!result.response.ok) return { result: 'unavailable' }
  const body = sessionRefreshSchema.safeParse(await result.response.json().catch(() => null))
  return body.success ? { result: 'refreshed', sessionToken: body.data.sessionToken } : { result: 'unavailable' }
}
