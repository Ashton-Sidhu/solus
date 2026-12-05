
import { z } from 'zod'

export const ATLASSIAN_CLI_SERVER_ID = 'atlassian-cli'
export const ATLASSIAN_CLI_SERVER_ADDRESS = `solus:${ATLASSIAN_CLI_SERVER_ID}`

export type AtlassianCliInstallStep =
  | { state: 'waiting' }
  | { state: 'downloading'; receivedBytes: number; totalBytes: number | null }
  | { state: 'checking' }
  | { state: 'done'; version: string; update?: AtlassianCliUpdate }
  | { state: 'failed'; reason: AtlassianCliInstallFailure; message: string }

export type AtlassianCliUpdate =
  | { state: 'downloading'; version: string; receivedBytes: number; totalBytes: number | null }
  | { state: 'checking'; version: string }
  | { state: 'failed'; version: string; message: string }

export type AtlassianCliInstallFailure = 'network' | 'checksum' | 'disk' | 'unsupported'

export function atlassianCliVersionText(install: AtlassianCliInstallStep, hostName: string): string {
  if (install.state !== 'done') return ''
  const inUse = `${install.version} on ${hostName}`
  if (!install.update) return inUse
  if (install.update.state === 'failed') return `${inUse}. The update to ${install.update.version} failed. Solus tries again later.`
  return `${inUse}. Updating to ${install.update.version}.`
}

export type AtlassianCliSignInMethod = 'oauth' | 'apiToken'

export type AtlassianCliSignInStep =
  | { state: 'waiting' }
  | { state: 'starting' }
  | { state: 'code'; userCode: string; verificationUrl: string; expiresAt: string }
  | { state: 'finishing' }
  | { state: 'done'; method: AtlassianCliSignInMethod; account: string }
  | { state: 'failed'; reason: AtlassianCliSignInFailure; message: string }

export type AtlassianCliSignInFailure = 'expired' | 'refused' | 'cancelled' | 'cli'

export interface AtlassianCliSite {
  name: string
  url: string
  cloudId: string
}

export type AtlassianCliSiteStep =
  | { state: 'waiting' }
  | { state: 'loading' }
  | { state: 'choosing'; sites: AtlassianCliSite[] }
  | { state: 'done'; site: AtlassianCliSite; sites: AtlassianCliSite[] }
  | { state: 'failed'; message: string }

export interface AtlassianCliSetup {
  install: AtlassianCliInstallStep
  signIn: AtlassianCliSignInStep
  site: AtlassianCliSiteStep
  rovoCommands: boolean
  revision: number
}

const integrationId = z.string().min(1)

export const atlassianCliSetupRequestSchema = z.discriminatedUnion('action', [
  z.object({ id: integrationId, action: z.literal('read') }).strict(),
  z.object({ id: integrationId, action: z.literal('install') }).strict(),
  z.object({ id: integrationId, action: z.literal('sign-in') }).strict(),
  z.object({ id: integrationId, action: z.literal('cancel') }).strict(),
  z.object({ id: integrationId, action: z.literal('reload-sites') }).strict(),
  z.object({
    id: integrationId,
    action: z.literal('api-token'),
    email: z.string().trim().min(3).max(320),
    token: z.string().trim().min(1).max(8192),
    site: z.string().trim().min(1).max(512),
  }).strict(),
  z.object({ id: integrationId, action: z.literal('choose-site'), cloudId: z.string().min(1).max(512) }).strict(),
  z.object({ id: integrationId, action: z.literal('rovo-commands'), enabled: z.boolean() }).strict(),
])
export type AtlassianCliSetupRequest = z.infer<typeof atlassianCliSetupRequestSchema>

export interface AtlassianCliSetupChangedEvent {
  setup: AtlassianCliSetup
}
