import type { NativeSolusAPI } from '@solus/contracts/host-api'
import type { AccountResponse, DirectoryResponse, UplinkDirectory } from '@solus/contracts/uplink'
import { configureCloudAccount, webCloudAccount, type CloudAccountSession } from './cloud-account'
import type { AccountState } from '@solus/contracts/account-types'
import { isSignedOutState, webUplinkAccountSource, type UplinkAccountSource } from './uplink-session'


let configuredSource: UplinkAccountSource | null | undefined
let startupDirectory: Promise<UplinkDirectory | null> | null = null

function detectSource(): UplinkAccountSource | null {
  const native = (globalThis as { window?: { solusNative?: NativeSolusAPI } }).window?.solusNative
  if (!native) return null
  let state: AccountState | undefined
  native.onAccountStateChange((next) => { state = next })
  void native.accountState().then((next) => { state ??= next }, () => {})
  return {
    listDirectory: () => native.uplinkListDirectory(),
    accessToken: (resource, options) => native.accountAccessToken(resource, options),
    isSignedOut: () => isSignedOutState(state),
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
  directory: UplinkDirectory | null
}

export interface ShellStartup {
  directory?: DirectoryResponse
  account?: AccountResponse
  settingsJson?: string
}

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
