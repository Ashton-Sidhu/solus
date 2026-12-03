import type { NativeSolusAPI } from '@solus/contracts/host-api'
import type { AccountResponse, DirectoryResponse, UplinkDirectory } from '@solus/contracts/uplink'
import { configureCloudAccount, webCloudAccount, type CloudAccountSession } from './cloud-account'
import type { AccountState } from '@solus/contracts/account-types'
import { isSignedOutState, webUplinkAccountSource, type UplinkAccountSource } from './uplink-session'

/**
 * The one account source this page has, resolved once (decision U9): the native
 * bridge on desktop, the page's `WebTokenSession` on the cloud-served web client,
 * nothing anywhere else. `configureUplinkAccountSource` lets the web boot path record
 * the account origin before any host is dialed.
 */

let configuredSource: UplinkAccountSource | null | undefined
let startupDirectory: Promise<UplinkDirectory | null> | null = null

function detectSource(): UplinkAccountSource | null {
  // The preload global, not `window.solus`: before a host connects the web client
  // installs a proxy there that answers every name, and would look like a bridge.
  // SAFETY: `solusNative` is what the desktop preload exposes (apps/desktop/src/renderer/env.d.ts).
  const native = (globalThis as { window?: { solusNative?: NativeSolusAPI } }).window?.solusNative
  if (!native) return null
  // Main holds the sign-in and pushes each change. Until it first answers, no dial is blocked on a guess.
  let state: AccountState | undefined
  native.onAccountStateChange((next) => { state = next })
  void native.accountState().then((next) => { state ??= next }, () => {})
  return {
    listDirectory: () => native.uplinkListDirectory(),
    accessToken: (resource, options) => native.accountAccessToken(resource, options),
    isSignedOut: () => isSignedOutState(state),
    issueEnrollmentTicket: () => native.uplinkIssueEnrollmentTicket(),
    loadOrganizationDirectory: (organizationId) => native.uplinkOrganizationDirectory(organizationId),
    startManagedHost: (hostId) => native.uplinkStartManagedHost(hostId),
    stopManagedHost: (hostId) => native.uplinkStopManagedHost(hostId),
    restartManagedHost: (hostId) => native.uplinkRestartManagedHost(hostId),
    updateManagedHostSpec: (hostId, change) => native.uplinkUpdateManagedHostSpec(hostId, change),
    deleteManagedHost: (hostId) => native.uplinkDeleteManagedHost(hostId),
    createManagedHost: (organizationId, options) => native.uplinkCreateManagedHost(organizationId, options),
    readAccount: () => native.uplinkReadAccount(),
    removeHost: (hostId) => native.uplinkRemoveHost(hostId),
    renameHost: (hostId, label) => native.uplinkRenameHost(hostId, label),
  }
}

export function configureUplinkAccountSource(source: UplinkAccountSource | null): void {
  configuredSource = source
  startupDirectory = null
}

/** Hand web boot's first directory read to the mounted connections store once.
 * Later refreshes still ask the account for current hosts. */
export function takeStartupDirectoryRead(): Promise<UplinkDirectory | null> | null {
  const read = startupDirectory
  startupDirectory = null
  return read
}

export function uplinkAccountSource(): UplinkAccountSource | null {
  if (configuredSource === undefined) configuredSource = detectSource()
  return configuredSource
}

export interface AccountOriginAdoption {
  kind: 'signed-in' | 'signed-out'
  /** The directory when signed in and the account origin answered. */
  directory: UplinkDirectory | null
}

/** What the account origin's shell carried for the first screen; each part is absent when its read failed. */
export interface ShellStartup {
  directory?: DirectoryResponse
  account?: AccountResponse
  /** The settings as JSON text, decoded at their first read (`takeShellSettings`). */
  settingsJson?: string
}

/**
 * Web boot on the account origin, which its shell names (`accountOriginShell` in the
 * web client; docs/plans/web-session-tokens.md, decision 4): the origin becomes the
 * account source at once, so hosts dial now and their tokens come with the first token
 * answer. The first screen's directory, account, and settings are the shell's, read
 * here once with no request; a part the shell did not carry is read from its account
 * route. A page with no session (a guest on a share link) is signed out.
 */
export async function adoptAccountOrigin(origin: string, session: CloudAccountSession | null, shell: ShellStartup = {}): Promise<AccountOriginAdoption> {
  if (!session) {
    configureUplinkAccountSource(null)
    return { kind: 'signed-out', directory: null }
  }
  const source = webUplinkAccountSource(origin, session)
  configureUplinkAccountSource(source)
  configureCloudAccount(webCloudAccount(origin, session, fetch, shell.settingsJson), shell.account)
  startupDirectory = shell.directory ? Promise.resolve({ directoryUrl: origin, ...shell.directory }) : source.listDirectory()
  return { kind: 'signed-in', directory: await startupDirectory }
}
