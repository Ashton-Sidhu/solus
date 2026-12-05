import { normalizeServerUrl, parsePairLink } from '@solus/client-core/pairing'
import { unreachableCause, type UnreachableCause } from '@solus/client-core/host-unreachable'
import { z } from 'zod'
import type { HostOperatingSystem } from '@solus/contracts/types'

export type ConnectInput =
  | { kind: 'link'; url: string; pairToken: string }
  | { kind: 'address'; url: string }
  | { kind: 'empty' }

export function classifyConnectInput(raw: string): ConnectInput {
  const trimmed = raw.trim()
  if (!trimmed) return { kind: 'empty' }
  const link = parsePairLink(trimmed)
  if (link) return { kind: 'link', url: link.url, pairToken: link.pairToken }
  return { kind: 'address', url: normalizeServerUrl(trimmed) }
}

export function pairTokenFromLocation(href: string): string | null {
  try {
    const url = new URL(href)
    if (url.pathname !== '/pair') return null
    return new URLSearchParams(url.hash.replace(/^#/, '')).get('token')
  } catch {
    return null
  }
}

export function pairHostFromLocation(href: string): string | null {
  const link = parsePairLink(href)
  return link && new URL(href).origin === 'https://app.solus.sh' ? link.url : null
}

export interface ProbedServer {
  ok: boolean
  name?: string
  requireAuth?: boolean
  installationId?: string
  os?: HostOperatingSystem
  unreachable?: UnreachableCause
}

export async function probeServer(url: string, timeoutMs = 3_000): Promise<ProbedServer> {
  const signal = AbortSignal.timeout(timeoutMs)
  let response: Response
  try {
    response = await fetch(`${url}/health`, { signal })
  } catch (error) {
    return { ok: false, unreachable: unreachableCause(error instanceof Error ? error : new Error(String(error)), signal.aborted) }
  }
  try {
    if (!response.ok) return { ok: false }
    const body = z.object({
      ok: z.boolean().optional().catch(undefined),
      name: z.string().optional().catch(undefined),
      requireAuth: z.boolean().optional().catch(undefined),
      installationId: z.string().optional().catch(undefined),
      os: z.enum(['macos', 'windows', 'linux']).optional().catch(undefined),
    }).catch({}).parse(await response.json())
    return {
      ok: body.ok === true,
      name: body.name,
      requireAuth: body.requireAuth,
      installationId: body.installationId,
      os: body.os,
    }
  } catch {
    return { ok: false }
  }
}
