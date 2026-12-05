
import { z } from 'zod'
import { hostRouteSchema, type HostRoute, type RouteSource } from '@solus/contracts/host-routes'
import { hostIdentityKeySchema } from '@solus/contracts/host-identity'
import { forwardCompatibleArray } from './forward-compat'

export interface HostCredential {
  token: string
  identityKey?: string
  tokenPairedOverHttps?: boolean
  routes: HostRoute[]
  routeOrder?: string[]
  ownerPairedAt?: number
}

export const DEVICE_ROUTE_SOURCES: ReadonlySet<RouteSource> = new Set(['pairing', 'user', 'discovery', 'ssh', 'page'])

export function isDeviceRoute(route: HostRoute): boolean {
  return DEVICE_ROUTE_SOURCES.has(route.source ?? 'pairing')
}

export function deviceRoutes(routes: readonly HostRoute[]): HostRoute[] {
  return routes.filter(isDeviceRoute)
}

export interface HostCredentialStorage {
  read(): Promise<ReadonlyMap<string, HostCredential>>
  write(hostId: string, credential: HostCredential): Promise<void>
  remove(hostId: string): Promise<void>
}

export const HOST_CREDENTIALS_KEY = 'solus.hostCredentials'
const RETIRED_KEYS = ['solus.servers', 'solus.workspaces']

const credentialSchema = z.object({
  hostId: z.string().min(1),
  token: z.string().catch(''),
  identityKey: hostIdentityKeySchema.optional().catch(undefined),
  tokenPairedOverHttps: z.boolean().optional().catch(undefined),
  routes: forwardCompatibleArray(hostRouteSchema).catch([]),
  routeOrder: z.array(z.string()).optional().catch(undefined),
  ownerPairedAt: z.number().optional().catch(undefined),
})
const credentialsSchema = forwardCompatibleArray(credentialSchema)

export function encodeCredentials(credentials: ReadonlyMap<string, HostCredential>): string {
  return JSON.stringify([...credentials].map(([hostId, credential]) => ({ hostId, ...credential })))
}

export function decodeCredentials(raw: string): Map<string, HostCredential> | null {
  let value: unknown
  try {
    value = JSON.parse(raw)
  } catch {
    return null
  }
  const decoded = credentialsSchema.safeParse(value)
  if (!decoded.success) return null
  const credentials = new Map<string, HostCredential>()
  for (const { hostId, ...entry } of decoded.data) {
    const credential: HostCredential = { token: entry.token, routes: entry.routes }
    if (entry.identityKey) credential.identityKey = entry.identityKey
    if (entry.tokenPairedOverHttps) credential.tokenPairedOverHttps = true
    if (entry.routeOrder) credential.routeOrder = entry.routeOrder
    if (entry.ownerPairedAt !== undefined) credential.ownerPairedAt = entry.ownerPairedAt
    credentials.set(hostId, credential)
  }
  return credentials
}

export interface CredentialTextStorage {
  getItem(key: string): string | null
  setItem(key: string, value: string): void
  removeItem(key: string): void
}

export function localStorageCredentials(storage: () => CredentialTextStorage | null = () => globalThis.localStorage ?? null): HostCredentialStorage {
  const readAll = (): Map<string, HostCredential> => {
    let raw: string | null = null
    try {
      raw = storage()?.getItem(HOST_CREDENTIALS_KEY) ?? null
    } catch {}
    if (!raw) return new Map()
    const decoded = decodeCredentials(raw)
    if (decoded) return decoded
    try {
      storage()?.removeItem(HOST_CREDENTIALS_KEY)
    } catch {}
    return new Map()
  }
  const writeAll = (credentials: ReadonlyMap<string, HostCredential>): void => {
    const target = storage()
    if (!target) return
    if (credentials.size === 0) target.removeItem(HOST_CREDENTIALS_KEY)
    else target.setItem(HOST_CREDENTIALS_KEY, encodeCredentials(credentials))
  }
  return {
    read: async () => {
      try {
        for (const key of RETIRED_KEYS) storage()?.removeItem(key)
      } catch {}
      return readAll()
    },
    write: async (hostId, credential) => {
      const credentials = readAll()
      credentials.set(hostId, credential)
      writeAll(credentials)
    },
    remove: async (hostId) => {
      const credentials = readAll()
      if (credentials.delete(hostId)) writeAll(credentials)
    },
  }
}
