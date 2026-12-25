import type { NativeSolusAPI } from '@solus/contracts/host-api'
import type { AccountResponse, DirectoryResponse, UplinkDirectory } from '@solus/contracts/uplink'
import { configureCloudAccount, webCloudAccount, type CloudAccountSession } from './cloud-account'
import { accountUser } from './account-user'
import { webUplinkAccountSource, type UplinkAccountSource } from './uplink-session'


declare const window: { solusNative?: NativeSolusAPI }

let configuredSource: UplinkAccountSource | null | undefined
let startupDirectory: Promise<UplinkDirectory | null> | null = null

function detectSource(): UplinkAccountSource | null {
  const native = 'window' in globalThis ? window?.solusNative : undefined
  if (!native) return null
  return {
    listDirectory: () => native.uplinkListDirectory(),
    accessToken: (resource, options) => native.accountAccessToken(resource, options),
    isSignedOut: () => accountUser.isSignedOut,
    loadOrganizationDirectory: (organizationId) => native.uplinkOrganizationDirectory(organizationId),
    startManagedHost: (hostId) => native.uplinkStartManagedHost(hostId),
    stopManagedHost: (hostId) => native.uplinkStopManagedHost(hostId),
    restartManagedHost: (hostId) => native.uplinkRestartManagedHost(hostId),
    updateManagedHostSpec: (hostId, change) => native.uplinkUpdateManagedHostSpec(hostId, change),
    createManagedHost: (organizationId, options) => native.uplinkCreateManagedHost(organizationId, options),
    readAccount: () => native.uplinkReadAccount(),
    removeHost: (hostId) => native.uplinkRemoveHost(hostId),
    renameHost: (hostId, label) => native.uplinkRenameHost(hostId, label),
    keepHost: (hostId) => native.uplinkKeepHost(hostId),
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
  configureCloudAccount(webCloudAccount(origin, session, undefined, shell.settingsJson), shell.account)
  startupDirectory = shell.directory ? Promise.resolve({ directoryUrl: origin, ...shell.directory }) : source.listDirectory()
  return { kind: 'signed-in', directory: await startupDirectory }
}
