import { describe, expect, test } from 'bun:test'
import { SolusServer, type HandlerCtx } from '@solus/server/transport/server'
import type { Principal } from '@solus/server/admission/principal'
import { currentPersonKey, currentIdentity, NoActingScopeError, withUserScope } from '@solus/server/connection-credentials/acting-scope'
import { installTestIdentities } from './helpers/acting-identities'

// plans/019-acting-identity.md: who a call acts as is decided once, at the edge.
// A member's call runs on their own identity with their own account
// connections; the host's owner and the host itself act as the host. Outside
// any edge there is no answer, and asking is an error, never the host.

const OWNER: Principal = { kind: 'owner', via: 'local', expiresAt: null, deviceId: null, deviceLabel: 'Mac' }
const MEMBER: Principal = { kind: 'org-member', userId: 'bob', organizationId: 'org1', organizationRole: 'member', teamIds: [], hostKind: 'cloud', displayName: 'Bob', deviceId: 'd1', expiresAt: 0, deviceLabel: 'Solus cloud' }
const SYSTEM: Principal = { kind: 'system' }

installTestIdentities()

interface Seen { personKey: string | null; identity: string }

function serverRecordingScope(seen: Seen[]): SolusServer {
  const server = new SolusServer()
  // A host-wide read: every principal here may call it.
  server.register('atlassianStatus', async () => {
    seen.push({ personKey: currentPersonKey(), identity: currentIdentity().cacheKey })
    // The scope must survive the handler's own awaits.
    await Promise.resolve()
    seen.push({ personKey: currentPersonKey(), identity: currentIdentity().cacheKey })
    return { connected: false, oauthAvailable: false, apiTokenAvailable: false }
  })
  return server
}

const ctxFor = (principal: Principal): HandlerCtx => ({ clientId: 'test', principal })

describe('the acting scope', () => {
  test('is an error outside any call, and is the person named for the duration of the call', async () => {
    // WHY: a call that forgot to say who it acts for used to get the host's
    // credentials silently; now it fails where it was forgotten.
    expect(() => currentPersonKey()).toThrow(NoActingScopeError)
    expect(() => currentIdentity()).toThrow(NoActingScopeError)
    const inside = await withUserScope('alice', async () => {
      await Promise.resolve()
      return { personKey: currentPersonKey(), identity: currentIdentity().cacheKey }
    })
    expect(inside).toEqual({ personKey: 'alice', identity: 'alice' })
    expect(() => currentIdentity()).toThrow(NoActingScopeError)
    // An inner scope replaces the outer one and ends with it.
    await withUserScope('alice', async () => {
      expect(withUserScope(null, () => [currentPersonKey(), currentIdentity().cacheKey])).toEqual([null, 'host'])
      expect(currentPersonKey()).toBe('alice')
    })
  })

  test('a dispatch runs the handler as the calling member, on their own identity', async () => {
    const seen: Seen[] = []
    await serverRecordingScope(seen).handle('atlassianStatus', [], ctxFor(MEMBER))
    expect(seen).toEqual([{ personKey: 'bob', identity: 'bob' }, { personKey: 'bob', identity: 'bob' }])
  })

  test("the host's owner and the host itself run on the host login; only the owner is a person", async () => {
    // WHY: the owner's processes use the host login as before, but they act for a
    // person with a key (docs/plans/access-model.md §2.1); the host's own work has none.
    const seen: Seen[] = []
    const server = serverRecordingScope(seen)
    await server.handle('atlassianStatus', [], ctxFor(OWNER))
    await server.handle('atlassianStatus', [], ctxFor(SYSTEM))
    expect(seen).toEqual([
      { personKey: 'host-owner', identity: 'host' },
      { personKey: 'host-owner', identity: 'host' },
      { personKey: null, identity: 'host' },
      { personKey: null, identity: 'host' },
    ])
  })

  test('two concurrent dispatches do not see each other', async () => {
    const seen: Seen[] = []
    const server = serverRecordingScope(seen)
    await Promise.all([server.handle('atlassianStatus', [], ctxFor(MEMBER)), server.handle('atlassianStatus', [], ctxFor(OWNER))])
    expect(seen.filter((entry) => entry.identity === 'bob' && entry.personKey === 'bob')).toHaveLength(2)
    expect(seen.filter((entry) => entry.identity === 'host' && entry.personKey === 'host-owner')).toHaveLength(2)
  })
})
