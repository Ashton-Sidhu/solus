import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { AccountState } from '@solus/contracts/account-types'
import type { CloudAddressState } from '@solus/contracts/cloud-address'
import type { ConnectionTokenResource } from '@solus/contracts/auth/clients'
import type { DesktopUpdateStatus } from '@solus/contracts/desktop-update-types'
import type { SystemAlert, SystemAlertTarget } from '@solus/contracts/notifications'
import type { ShareDialogLog } from '@solus/contracts/sharing'
import type { AccountSettingsPatchRequest } from '@solus/contracts/settings'
import type { HostPolicyAssignRequest, HostPolicyCreateRequest, PolicyWriteRequest, UpdateOrganizationRequest } from '@solus/contracts/policy-api'
import type { OrganizationInsightsFilter, OrganizationInsightsPageRequest } from '@solus/contracts/organization-insights'
import type { UpdateServiceInstallationRequest } from '@solus/contracts/services'
import type { AgentProfileEntriesWrite } from '@solus/contracts/agent-profile'
import type { AccountDocumentRequest } from '@solus/contracts/account-documents'
import type { VaultSaveKeyRequest, VaultConnectRequest } from '@solus/contracts/vault'
import type { ManagedHostSpecChangeRequest, ManagedHostSpecRequest } from '@solus/contracts/uplink'
import { isAppFullscreenElement } from '../main/html-fullscreen'

const LOCAL_CONNECTION_CHANNEL = 'solus:local-connection'

export type { LocalConnectionInfo, SolusAPI } from '@solus/contracts/host-api'
import type { LocalConnectionInfo } from '@solus/contracts/host-api'

export type { NativeSolusAPI } from '@solus/contracts/host-api'
import type { GuestShortcut, NativeContextMenuItem, NativeSolusAPI } from '@solus/contracts/host-api'
import type { NativeServerForwardRequest } from '@solus/contracts/running-servers'
import type { AppShortcutOffer, AppShortcutRequest, AppShortcutTarget, AppWindowRequest, AppWindowWorkspaceRequest } from '@solus/contracts/app-shortcuts'
import type { AppDesktopEvent, AppDesktopValue, AppPermissionChange } from '@solus/contracts/app-desktop'



const localConnectionPromise: Promise<LocalConnectionInfo | null> = ipcRenderer.invoke(LOCAL_CONNECTION_CHANNEL)



function channelFanOut<Args extends unknown[]>(channel: string): (cb: (...args: Args) => void) => () => void {
  const callbacks = new Set<(...args: Args) => void>()
  ipcRenderer.on(channel, (_event: IpcRendererEvent, ...args: Args) => {
    for (const cb of callbacks) cb(...args)
  })
  return (cb) => {
    callbacks.add(cb)
    return () => { callbacks.delete(cb) }
  }
}

const subscribeQuoteSelection = channelFanOut<[text: string, sourceTabId: string]>('solus:quote-selection')
const subscribeAskSelectionInNewSession
  = channelFanOut<[text: string, sourceTabId: string]>('solus:ask-selection-in-new-session')
const subscribeOpenSelectedLink = channelFanOut<[url: string, sourceTabId: string]>('solus:open-selected-link')
const subscribeContextMenuItem = channelFanOut<[id: string]>('solus:context-menu-item')
const subscribeSystemAlertClick = channelFanOut<[target: SystemAlertTarget]>('solus:system-alert-clicked')
const subscribeThemeChange = channelFanOut<[isDark: boolean]>('solus:theme-changed')
const subscribeWindowShown = channelFanOut<[]>('solus:window-shown')
const subscribeWindowHidden = channelFanOut<[]>('solus:window-hidden')
const subscribeTrackpadScroll = channelFanOut<[phase: 'begin' | 'end']>('solus:trackpad-scroll')
const subscribeGuestShortcut = channelFanOut<[shortcut: GuestShortcut]>('solus:guest-shortcut')
const subscribeAccountStateChange = channelFanOut<[state: AccountState]>('solus:account-state-changed')
const subscribeCloudAddressChange = channelFanOut<[address: CloudAddressState]>('solus:cloud-address-changed')
const subscribeUpdateStatusChange = channelFanOut<[status: DesktopUpdateStatus]>('solus:update-status-changed')

const nativeApi: NativeSolusAPI = {
  serverForwardStart: (request: NativeServerForwardRequest) => ipcRenderer.invoke('solus:server-forward-start', request),
  serverForwardStop: (forwardId: string) => ipcRenderer.invoke('solus:server-forward-stop', forwardId),
  serverForwardList: () => ipcRenderer.invoke('solus:server-forward-list'),
  getPlatform: () => process.platform,
  getLocalConnection: () => localConnectionPromise,
  refreshLocalSessionToken: () =>
    ipcRenderer.invoke(LOCAL_CONNECTION_CHANNEL).then((info: LocalConnectionInfo | null) => info?.token ?? ''),
  setLocalHostEnabled: (enabled: boolean) => ipcRenderer.invoke('solus:set-local-host-enabled', enabled),
  openExternal: (url: string, options?: { hideAppAfterOpen?: boolean }) =>
    ipcRenderer.invoke('solus:open-external', url, options),
  setNeedsYouBadge: (count: number) => ipcRenderer.invoke('solus:set-needs-you-badge', count),
  showSystemAlert: (alert: SystemAlert) => ipcRenderer.invoke('solus:show-system-alert', alert),
  onSystemAlertClick: subscribeSystemAlertClick,
  logShareDialog: (row: ShareDialogLog) =>
    ipcRenderer.send('solus:log-share-dialog', row),
  rendererReady: () => ipcRenderer.send('solus:renderer-ready'),
  rendererMounted: () => ipcRenderer.send('solus:renderer-mounted'),
  prepareFileDrag: (name: string, data: ArrayBuffer) => ipcRenderer.invoke('solus:prepare-file-drag', name, data),
  showLocalFileCopy: (name, data, action) => ipcRenderer.invoke('solus:show-local-file-copy', name, data, action),
  downloadHostAsset: (url: string) => ipcRenderer.invoke('solus:download-host-asset', url),
  startFileDrag: (token: string) => ipcRenderer.invoke('solus:start-file-drag', token),
  getPathForFile: (file: File) => webUtils.getPathForFile(file),
  readAttachmentBytes: (path: string, mime: string) =>
    ipcRenderer.invoke('solus:read-attachment-bytes', path, mime),
  setZoomFactor: (factor: number) =>
    ipcRenderer.send('solus:set-zoom-factor', factor),
  allowSessionWindow: (name: string) => ipcRenderer.invoke('solus:allow-session-window', name),
  revealSessionWindow: (name: string | null) => ipcRenderer.invoke('solus:reveal-session-window', name),
  setQuoteContext: (tabId: string | null) =>
    ipcRenderer.send('solus:set-quote-context', tabId),
  onQuoteSelection: subscribeQuoteSelection,
  onAskSelectionInNewSession: subscribeAskSelectionInNewSession,
  onOpenSelectedLink: subscribeOpenSelectedLink,
  setContextMenuItems: (items: NativeContextMenuItem[]) =>
    ipcRenderer.send('solus:set-context-menu-items', items),
  onContextMenuItem: subscribeContextMenuItem,
  onThemeChange: subscribeThemeChange,
  onWindowShown: subscribeWindowShown,
  onWindowHidden: subscribeWindowHidden,
  onTrackpadScroll: subscribeTrackpadScroll,
  setGuestShortcuts: (shortcuts: GuestShortcut[]) =>
    ipcRenderer.send('solus:set-guest-shortcuts', shortcuts),
  onGuestShortcut: subscribeGuestShortcut,
  accountState: () => ipcRenderer.invoke('solus:account-state'),
  accountSignIn: () => ipcRenderer.invoke('solus:account-sign-in'),
  accountCancelSignIn: () => ipcRenderer.send('solus:account-cancel-sign-in'),
  accountSignOut: () => ipcRenderer.invoke('solus:account-sign-out'),
  accountRetryVerify: () => ipcRenderer.invoke('solus:account-retry-verify'),
  onAccountStateChange: subscribeAccountStateChange,
  cloudAddress: () => ipcRenderer.invoke('solus:cloud-address'),
  setCloudAddress: (address: string | null) => ipcRenderer.invoke('solus:cloud-address-set', address),
  onCloudAddressChange: subscribeCloudAddressChange,
  uplinkListDirectory: () => ipcRenderer.invoke('solus:uplink-directory'),
  accountAccessToken: (resource: ConnectionTokenResource, options?: { refused?: string }) => ipcRenderer.invoke('solus:account-access-token', resource, options),
  uplinkStartManagedHost: (hostId: string) => ipcRenderer.invoke('solus:uplink-start-managed-host', hostId),
  uplinkStopManagedHost: (hostId: string) => ipcRenderer.invoke('solus:uplink-stop-managed-host', hostId),
  uplinkRestartManagedHost: (hostId: string) => ipcRenderer.invoke('solus:uplink-restart-managed-host', hostId),
  uplinkUpdateManagedHostSpec: (hostId: string, change: ManagedHostSpecChangeRequest) => ipcRenderer.invoke('solus:uplink-update-managed-host-spec', hostId, change),
  uplinkCreateManagedHost: (organizationId: string, options: { label?: string; spec?: ManagedHostSpecRequest }) => ipcRenderer.invoke('solus:uplink-create-managed-host', organizationId, options),
  uplinkReadAccount: () => ipcRenderer.invoke('solus:uplink-read-account'),
  uplinkRemoveHost: (hostId: string) => ipcRenderer.invoke('solus:uplink-remove-host', hostId),
  uplinkRenameHost: (hostId: string, label: string) => ipcRenderer.invoke('solus:uplink-rename-host', hostId, label),
  uplinkKeepHost: (hostId: string) => ipcRenderer.invoke('solus:uplink-keep-host', hostId),
  accountSettingsGet: () => ipcRenderer.invoke('solus:account-settings-get'),
  accountSettingsPatch: (version: string, request: AccountSettingsPatchRequest) => ipcRenderer.invoke('solus:account-settings-patch', version, request),
  accountSettingsDelete: () => ipcRenderer.invoke('solus:account-settings-delete'),
  accountAgentProfileGet: () => ipcRenderer.invoke('solus:account-agent-profile-get'),
  accountAgentProfilePatch: (version: string, request: AgentProfileEntriesWrite) => ipcRenderer.invoke('solus:account-agent-profile-patch', version, request),
  accountAgentProfileDelete: () => ipcRenderer.invoke('solus:account-agent-profile-delete'),
  accountDocument: (request: AccountDocumentRequest) => ipcRenderer.invoke('solus:account-document', request),
  accountVault: () => ipcRenderer.invoke('solus:account-vault'),
  accountVaultConnect: (request: VaultConnectRequest) => ipcRenderer.invoke('solus:account-vault-connect', request),
  accountVaultSaveKey: (request: VaultSaveKeyRequest) => ipcRenderer.invoke('solus:account-vault-save-key', request),
  accountVaultDisconnect: (credentialKey: string) => ipcRenderer.invoke('solus:account-vault-disconnect', credentialKey),
  organizationPolicyGet: (organizationId: string) => ipcRenderer.invoke('solus:organization-policy-get', organizationId),
  organizationPolicyPut: (organizationId: string, version: string, request: PolicyWriteRequest) =>
    ipcRenderer.invoke('solus:organization-policy-put', organizationId, version, request),
  hostPoliciesGet: (organizationId: string) => ipcRenderer.invoke('solus:host-policies-get', organizationId),
  organizationHostsGet: (organizationId: string) => ipcRenderer.invoke('solus:organization-hosts-get', organizationId),
  hostPolicyCreate: (organizationId: string, request: HostPolicyCreateRequest) => ipcRenderer.invoke('solus:host-policy-create', organizationId, request),
  hostPolicyPut: (organizationId: string, policyId: string, version: string, request: PolicyWriteRequest) =>
    ipcRenderer.invoke('solus:host-policy-put', organizationId, policyId, version, request),
  hostPolicyDelete: (organizationId: string, policyId: string) => ipcRenderer.invoke('solus:host-policy-delete', organizationId, policyId),
  hostPolicyAssign: (organizationId: string, hostId: string, request: HostPolicyAssignRequest) =>
    ipcRenderer.invoke('solus:host-policy-assign', organizationId, hostId, request),
  hostPolicyUnassign: (organizationId: string, hostId: string) => ipcRenderer.invoke('solus:host-policy-unassign', organizationId, hostId),
  organizationGet: (organizationId: string) => ipcRenderer.invoke('solus:organization-get', organizationId),
  organizationPatch: (organizationId: string, version: string, request: UpdateOrganizationRequest) =>
    ipcRenderer.invoke('solus:organization-patch', organizationId, version, request),
  serviceInstallationsGet: (organizationId: string) => ipcRenderer.invoke('solus:service-installations-get', organizationId),
  serviceInstallationPatch: (organizationId: string, installationId: string, request: UpdateServiceInstallationRequest) =>
    ipcRenderer.invoke('solus:service-installation-patch', organizationId, installationId, request),
  serviceInstallationRevoke: (organizationId: string, installationId: string) =>
    ipcRenderer.invoke('solus:service-installation-revoke', organizationId, installationId),
  serviceInstallationRunsGet: (installationId: string) => ipcRenderer.invoke('solus:service-installation-runs-get', installationId),
  organizationInsightsSummary: (organizationId: string, filter: OrganizationInsightsFilter) =>
    ipcRenderer.invoke('solus:organization-insights-summary', organizationId, filter),
  organizationInsightsTurns: (organizationId: string, request: OrganizationInsightsPageRequest) =>
    ipcRenderer.invoke('solus:organization-insights-turns', organizationId, request),
  organizationInsightsTurn: (organizationId: string, turnId: string) =>
    ipcRenderer.invoke('solus:organization-insights-turn', organizationId, turnId),
  uplinkOrganizationDirectory: (organizationId: string) => ipcRenderer.invoke('solus:uplink-organization-directory', organizationId),
  updateStatus: () => ipcRenderer.invoke('solus:update-status'),
  checkForUpdate: () => ipcRenderer.invoke('solus:update-check'),
  downloadUpdate: () => ipcRenderer.invoke('solus:update-download'),
  restartToUpdate: () => ipcRenderer.send('solus:update-restart'),
  setUpdateAutoDownload: (enabled: boolean) => ipcRenderer.invoke('solus:update-set-auto-download', enabled),
  onUpdateStatusChange: subscribeUpdateStatusChange,
  appShortcuts: () => ipcRenderer.invoke('solus:app-shortcuts'),
  addAppShortcut: (request: AppShortcutRequest) => ipcRenderer.invoke('solus:app-shortcut-add', request),
  removeAppShortcut: (target: AppShortcutTarget) => ipcRenderer.invoke('solus:app-shortcut-remove', target),
  openAppWindow: (request: AppWindowRequest) => ipcRenderer.invoke('solus:app-window-open', request),
  onAppShortcutOffer: channelFanOut<[offer: AppShortcutOffer]>('solus:app-shortcut-offer'),
  requestWorkspace: (request: AppWindowWorkspaceRequest) => ipcRenderer.send('solus:app-window-workspace-request', request),
  onWorkspaceRequest: channelFanOut<[request: AppWindowWorkspaceRequest]>('solus:workspace-request'),
  onAppShortcutsChanged: channelFanOut<[]>('solus:app-shortcuts-changed'),
  setAppMenuBarPage: (page: { width: number; height: number } | null) => ipcRenderer.send('solus:app-menu-bar-page', page),
  setAppWindowIcon: (png: Uint8Array) => ipcRenderer.send('solus:app-window-icon', png),
  appDesktopCall: (operation: string, args: AppDesktopValue) => ipcRenderer.invoke('solus:app-desktop-call', operation, args),
  onAppDesktopEvent: channelFanOut<[event: AppDesktopEvent]>('solus:app-desktop-event'),
  appPermissions: () => ipcRenderer.invoke('solus:app-permissions'),
  setAppPermission: (change: AppPermissionChange) => ipcRenderer.invoke('solus:app-permission-set', change),
  forgetApp: (target: AppShortcutTarget) => ipcRenderer.invoke('solus:app-forget', target),
  onAppPermissionsChanged: channelFanOut<[]>('solus:app-permissions-changed'),
}

contextBridge.exposeInMainWorld('solusNative', nativeApi)



let isAppFullscreen = false
ipcRenderer.send('solus:html-fullscreen', false)
document.addEventListener('fullscreenchange', () => {
  const next = isAppFullscreenElement(document.fullscreenElement)
  if (next === isAppFullscreen) return
  isAppFullscreen = next
  ipcRenderer.send('solus:html-fullscreen', next)
})
