/**
 * The Atlassian CLI server (docs/plans/atlassian-cli-server.md): Atlassian
 * through the Teamwork Graph CLI that Solus installs on a host, for a person
 * whose organization does not permit the callback of the Rovo MCP server.
 *
 * The setup of the connection has three steps with a state of their own. The
 * host owns the setup: a download continues when the dialog closes, and each
 * client that opens the dialog shows the same step (§13).
 */

import { z } from 'zod'

/** The id of the Solus MCP server, in the address `solus:atlassian-cli`. */
export const ATLASSIAN_CLI_SERVER_ID = 'atlassian-cli'
export const ATLASSIAN_CLI_SERVER_ADDRESS = `solus:${ATLASSIAN_CLI_SERVER_ID}`

/** The install of the CLI's binary on the host. One for the host, the same for each person there. */
export type AtlassianCliInstallStep =
  | { state: 'waiting' }
  | { state: 'downloading'; receivedBytes: number; totalBytes: number | null }
  /** The download is complete and its SHA-256 is compared with Atlassian's. */
  | { state: 'checking' }
  /** `update`: a newer CLI is on its way. The connection works with `version` until the update is done. */
  | { state: 'done'; version: string; update?: AtlassianCliUpdate }
  | { state: 'failed'; reason: AtlassianCliInstallFailure; message: string }

/**
 * The host installs a newer CLI beside the one in use, then changes to it.
 * Nothing stops while it does. A failed update is tried again at the next
 * check, and the installed version stays in use.
 */
export type AtlassianCliUpdate =
  | { state: 'downloading'; version: string; receivedBytes: number; totalBytes: number | null }
  | { state: 'checking'; version: string }
  | { state: 'failed'; version: string; message: string }

/** `unsupported`: Atlassian has no build for this host's platform. */
export type AtlassianCliInstallFailure = 'network' | 'checksum' | 'disk' | 'unsupported'

/**
 * The CLI's version for the row of a connected server, the same words on each
 * client: the version in use and where, then an update that is on its way or
 * that failed. Empty before the CLI is installed.
 */
export function atlassianCliVersionText(install: AtlassianCliInstallStep, hostName: string): string {
  if (install.state !== 'done') return ''
  const inUse = `${install.version} on ${hostName}`
  if (!install.update) return inUse
  if (install.update.state === 'failed') return `${inUse}. The update to ${install.update.version} failed. Solus tries again later.`
  return `${inUse}. Updating to ${install.update.version}.`
}

export type AtlassianCliSignInMethod = 'oauth' | 'apiToken'

/** One person's sign-in. */
export type AtlassianCliSignInStep =
  | { state: 'waiting' }
  | { state: 'starting' }
  /** The CLI waits for the person's approval of this code at Atlassian. `expiresAt` is an ISO-8601 instant. */
  | { state: 'code'; userCode: string; verificationUrl: string; expiresAt: string }
  /** Atlassian approved; the CLI saves the sign-in. */
  | { state: 'finishing' }
  | { state: 'done'; method: AtlassianCliSignInMethod; account: string }
  | { state: 'failed'; reason: AtlassianCliSignInFailure; message: string }

/** `cli`: the CLI ended in a way Solus does not know. */
export type AtlassianCliSignInFailure = 'expired' | 'refused' | 'cancelled' | 'cli'

export interface AtlassianCliSite {
  /** The site's name at Atlassian, such as `acme`. */
  name: string
  /** The site's origin, such as `https://acme.atlassian.net`. */
  url: string
  cloudId: string
}

/** The site that the person's calls use. */
export type AtlassianCliSiteStep =
  | { state: 'waiting' }
  | { state: 'loading' }
  | { state: 'choosing'; sites: AtlassianCliSite[] }
  /** `sites`: each site of the account, so the person can change the site of a complete connection. */
  | { state: 'done'; site: AtlassianCliSite; sites: AtlassianCliSite[] }
  | { state: 'failed'; message: string }

export interface AtlassianCliSetup {
  install: AtlassianCliInstallStep
  signIn: AtlassianCliSignInStep
  site: AtlassianCliSiteStep
  /** The person turned on the commands that use Rovo credits. False until they have a connection. */
  rovoCommands: boolean
  /** Grows with each change, so a client drops an older copy. */
  revision: number
}

const integrationId = z.string().min(1)

/**
 * One request of the setup, by `action`. Each answers with the setup as it is
 * after the action; later changes arrive as `integration.cliSetupChanged`.
 * `sign-in` starts the OAuth sign-in and is also "New code". `cancel` stops
 * the person's sign-in, else the download. `choose-site` also changes the
 * site of a complete connection.
 */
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

/** A person's setup changed. Delivered to that person's clients only; the whole record, so a client needs no order of events. */
export interface AtlassianCliSetupChangedEvent {
  setup: AtlassianCliSetup
}
