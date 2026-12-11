import { z } from 'zod'
import { OAuthSession, type BrowserAuthorizer, type StoredGrant, type TokenStore } from '@solus/client-core/oauth-session'
import { SOLUS_CLIENT_IDS } from '@solus/contracts/auth/clients'
import { httpClient } from '@solus/client-core/http-request'
import { cloudApi, valueOf, type SolusCloudApi } from '@solus/client-core/sdk/cloud-api'
import type { HostRegistrationRequest, OrganizationRole, UplinkStatus } from '@solus/contracts/uplink'
import type { CloudHost, CloudScenarioContext } from './cloud-mode'
import { LabClient } from './client'
import { accountCall, cookieOf, type CloudPersona, type LocalCloudStack } from './local-cloud'


function memoryStore(): TokenStore {
  let grant: StoredGrant | null = null
  return { load: () => grant, save: (next) => { grant = next }, clear: () => { grant = null } }
}

const authorizeAnswerSchema = z.object({ url: z.string().min(1) })

const REDIRECT_URIS = { desktop: 'http://127.0.0.1:53999/callback', mobile: 'solus://auth/callback' } as const
export type LabSignInClient = keyof typeof REDIRECT_URIS

function cookieAuthorizer(origin: string, cookie: string, redirectUri: string): BrowserAuthorizer {
  return {
    async start() {
      return {
        redirectUri,
        async complete(authorizeUrl) {
          const response = await fetch(authorizeUrl, { headers: { cookie, accept: 'application/json', connection: 'close' }, redirect: 'manual' })
          const location = response.headers.get('location') ?? authorizeAnswerSchema.safeParse(await response.json().catch(() => null)).data?.url
          if (!location) throw new Error(`The authorize endpoint answered ${response.status} with no redirect`)
          const callback = new URL(location, origin)
          if (!callback.href.startsWith(redirectUri)) throw new Error(`The authorize endpoint sent the browser to ${callback.origin}${callback.pathname}, not the callback`)
          return callback
        },
        cancel() {},
      }
    },
  }
}

export interface SignedIn {
  persona: CloudPersona
  oauth: OAuthSession
  clientId: string
  store: TokenStore
  websiteCookie: string
  revocations: number[]
}

export async function signIn(stack: LocalCloudStack, persona: CloudPersona, client: LabSignInClient = 'desktop'): Promise<SignedIn> {
  const website = await accountCall(stack.origin, '/api/auth/sign-in/email', { body: { email: persona.email, password: persona.password } })
  if (!website.ok) throw new Error(`${persona.name}'s website sign-in answered ${website.status}: ${await website.text()}`)
  const websiteCookie = cookieOf(website)
  const store = memoryStore()
  const revocations: number[] = []
  const oauth = new OAuthSession({
    cloudOrigin: stack.origin,
    clientId: SOLUS_CLIENT_IDS[client],
    store,
    authorizer: cookieAuthorizer(stack.origin, websiteCookie, REDIRECT_URIS[client]),
    fetch: async (input, init) => {
      const response = await fetch(input, init)
      if (new URL(String(input)).pathname.endsWith('/oauth2/revoke')) revocations.push(response.status)
      return response
    },
    now: () => Date.now(),
  })
  const end = await oauth.signIn()
  if (end !== 'approved') throw new Error(`${persona.name}'s sign-in ended ${end}`)
  return { persona, oauth, clientId: SOLUS_CLIENT_IDS[client], store, websiteCookie, revocations }
}

export interface HostAddress {
  localUrl: string
  tunnelUrl: string
}

export function localOwnerClient(host: HostAddress, persona: CloudPersona): LabClient {
  return new LabClient({
    persona: { id: persona.name.toLowerCase(), kind: 'host-owner', userId: persona.userId, displayName: persona.name },
    hostUrl: host.localUrl,
    hostId: 'unregistered',
    hostKind: 'personal',
    credentialFree: true,
  })
}

export function accountCloud(stack: LocalCloudStack, signedIn: SignedIn): SolusCloudApi {
  return cloudApi(httpClient({
    baseUrl: stack.origin,
    token: (refused) => signedIn.oauth.accessToken({ kind: 'account' }, refused),
    headers: () => ({ connection: 'close' }),
    redirect: 'manual',
  }))
}

export async function registerHost(ctx: CloudScenarioContext, host: CloudHost, owner: SignedIn, cloudMachine?: { organizationId: string; address?: string }): Promise<UplinkStatus> {
  const { stack } = ctx
  const ticket = valueOf(await accountCloud(stack, owner).createEnrollmentTicket({ body: cloudMachine ? { organizationId: cloudMachine.organizationId } : {} }))
  const request: HostRegistrationRequest = { ticket: ticket.ticket, directoryUrl: stack.origin }
  if (cloudMachine?.address) request.address = cloudMachine.address
  if (!cloudMachine) await ctx.restartHost(host, request)
  const local = localOwnerClient(host, owner.persona)
  const dialed = await local.connect()
  if (!dialed.ok) throw new Error(`The local owner could not connect: ${JSON.stringify(dialed)}`)
  try {
    return cloudMachine ? await local.rpc('uplinkRegister', request) : await local.rpc('uplinkStatus')
  } finally {
    local.close()
  }
}

export function hostClient(host: HostAddress, signedIn: SignedIn, hostId: string, options: { asOwner: boolean; organizationId?: string; organizationRole?: OrganizationRole }): LabClient {
  const persona = signedIn.persona
  return new LabClient({
    persona: options.asOwner
      ? { id: persona.name.toLowerCase(), kind: 'host-owner', userId: persona.userId, displayName: persona.name }
      : { id: persona.name.toLowerCase(), kind: 'org-member', userId: persona.userId, displayName: persona.name, organizationId: options.organizationId ?? persona.organizationId, organizationRole: options.organizationRole ?? persona.organizationRole, teamIds: [] },
    hostUrl: host.localUrl,
    hostId,
    hostKind: 'personal',
    organizationId: options.asOwner ? options.organizationId : undefined,
    accessToken: () => signedIn.oauth.accessToken({ kind: 'host', hostId }),
  })
}
