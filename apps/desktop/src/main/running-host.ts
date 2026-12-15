import { join } from 'node:path'
import { z } from 'zod'
import { readHostHealth, refreshHostSession } from '@solus/client-core/host-http'
import { pairServer } from '@solus/client-core/pairing'
import { createAdminHeaders, readServerKeys } from '@solus/contracts/admin-auth'
import type { LocalConnectionInfo } from '@solus/contracts/host-api'
import { newHealthNonce } from '@solus/contracts/host-identity'
import { verifyHostProof } from '@solus/contracts/host-proof'
import { readHostPublicKey } from '@solus/server/host/host-identity'
import type { ServerLock } from '@solus/server/host/server-lock'
import { solusDir } from '@solus/server/platform/paths'
import type { AccountCipher } from './account/account-store'
import { LocalOwnerToken } from './local-owner-token'

const TIMEOUT_MS = 8_000
const pairingSchema = z.object({ token: z.string().min(1), hostId: z.string().min(1) })

function loopbackAddress(host: string) {
  if (host === '::1' || host === '::') return '[::1]'
  if (host === 'localhost') return host
  if (host === '127.0.0.1' || host === '0.0.0.0') return '127.0.0.1'
  throw new Error('The running Solus server must listen on a loopback address. Check SOLUS_HOST and restart the server.')
}

export function runningHostConnection(owner: ServerLock, userData: string, cipher: AccountCipher): () => Promise<LocalConnectionInfo> {
  const address = loopbackAddress(owner.host)
  const url = `http://${address}:${owner.port}`
  const dir = solusDir()
  const keys = readServerKeys(dir)
  if (!keys) throw new Error('Cannot read the keys of the running Solus server. Check the Solus data folder.')
  const { hostId, signingKey } = keys
  const localFetch: typeof fetch = (input, options) => fetch(input, {
    ...options, redirect: 'error', signal: options?.signal ?? AbortSignal.timeout(TIMEOUT_MS),
  })
  let identityKey: string | null = null
  let session: LocalOwnerToken | null = null
  return async () => {
    const nonce = newHealthNonce()
    const health = await readHostHealth(localFetch, url, AbortSignal.timeout(TIMEOUT_MS), nonce)
    identityKey ??= readHostPublicKey(dir)
    if (!identityKey || health?.hostId !== hostId || !health.proof || !verifyHostProof(identityKey, nonce, hostId, health.proof)) {
      throw new Error(`Cannot verify the Solus server on port ${owner.port}. Check that the server is running and try again.`)
    }
    session ??= new LocalOwnerToken({
      file: join(userData, `server-session-${identityKey}.bin`),
      cipher,
      accept: async (token) => {
        const refreshed = await refreshHostSession(localFetch, url, token, TIMEOUT_MS)
        if (refreshed.result === 'unavailable') throw new Error('The running Solus server could not refresh the desktop connection. Try again.')
        return refreshed.result === 'refreshed' ? refreshed.sessionToken : null
      },
      issue: async () => {
        const response = await localFetch(`${url}/pair/open`, { method: 'POST', headers: { ...createAdminHeaders(signingKey) } })
        if (!response.ok) throw new Error(`The running Solus server refused desktop pairing (HTTP ${response.status}).`)
        const pairing = pairingSchema.parse(await response.json())
        if (pairing.hostId !== hostId) throw new Error('The local Solus server changed during pairing.')
        const paired = await pairServer({ url, pairToken: pairing.token, deviceLabel: 'Solus desktop', fetchImpl: localFetch })
        if (paired.hostId !== hostId || paired.server.identityKey !== identityKey) throw new Error('The local Solus server changed during pairing.')
        return paired.sessionToken
      },
    })
    return { hostId, port: owner.port, attached: { address, identityKey }, token: await session.current() }
  }
}
