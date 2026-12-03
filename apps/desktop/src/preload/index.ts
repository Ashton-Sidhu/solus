import { contextBridge, ipcRenderer, webUtils, type IpcRendererEvent } from 'electron'
import type { AccountState } from '@solus/contracts/account-types'
import type { CloudAddressState } from '@solus/contracts/cloud-address'
import type { ConnectionTokenResource } from '@solus/contracts/auth/clients'
import type { DesktopUpdateStatus } from '@solus/contracts/desktop-update-types'
import type { ClientNotificationRequest, NotificationSoundLog } from '@solus/contracts/notification-types'
import type { ShareDialogLog } from '@solus/contracts/sharing'
import type { AccountSettingsPatchRequest } from '@solus/contracts/settings'
import type { HostPolicyAssignRequest, HostPolicyCreateRequest, OrganizationSettingsPatchRequest, PolicyWriteRequest } from '@solus/contracts/policy-api'
import type { OrganizationInsightsFilter, OrganizationInsightsPageRequest, OrganizationInsightsTraceRequest } from '@solus/contracts/organization-insights'
import type { AccountAgentProfilePatchRequest } from '@solus/contracts/agent-profile'
import type { AccountDocumentRequest } from '@solus/contracts/account-documents'
import type { VaultSaveKeyRequest, VaultConnectRequest, VaultDisconnectRequest } from '@solus/contracts/vault'
import type { ManagedHostSpecChangeRequest, ManagedHostSpecRequest } from '@solus/contracts/uplink'
import { isAppFullscreenElement } from '../main/html-fullscreen'

const LOCAL_CONNECTION_CHANNEL = 'solus:local-connection'

export type { LocalConnectionInfo, SolusAPI } from '@solus/contracts/host-api'
import type { LocalConnectionInfo } from '@solus/contracts/host-api'

export type { NativeSolusAPI } from '@solus/contracts/host-api'
import type { GuestShortcut, NativeSolusAPI } from '@solus/contracts/host-api'
import type { NativeServerForwardRequest } from '@solus/contracts/running-servers'
import type { AppShortcutOffer, AppShortcutRequest, AppShortcutTarget, AppWindowRequest, AppWindowWorkspaceRequest } from '@solus/contracts/app-shortcuts'
import type { AppDesktopEvent, AppDesktopValue, AppPermissionChange } from '@solus/contracts/app-desktop'

// Main has finished booting the local server before it creates either renderer
// window. Start this immutable bootstrap lookup while the preload itself is
// evaluating so HTML parsing and renderer startup do not sit behind a fresh IPC
// round trip. Null when the local host is off.
const localConnectionPromise: Promise<LocalConnectionInfo | null> = ipcRenderer.invoke(LOCAL_CONNECTION_CHANNEL)

// One IPC listener per channel, fanned out to however many callers subscribe.
// A listener per caller crossed Node's ten-listener warning threshold on
// `solus:window-shown`: the renderer keeps every tab mounted, so each tab
// holding a composer added its own.
function channelFanOut<Args extends unknown[]>(channel: string): (cb: (...args: Args) => void) => () => void {
  const callbacks = new Set<(...args: Args) => void>()
  ipcRenderer.on(channel, (_event: IpcRendererEvent, ...args: unknown[]) => {
    // SAFETY: main sends exactly `Args` on this channel — the channel name and
    // the payload type are fixed together at each `channelFanOut` call below.
    const payload = args as Args
    for (const cb of callbacks) cb(...payload)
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
const subscribeOpenRoute = channelFanOut<[route: string]>('solus:open-route')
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
  setActivityBadge: (sessionKeys: string[]) => ipcRenderer.invoke('solus:set-activity-badge', sessionKeys),
  onActivityAcknowledged: channelFanOut<[]>('solus:activity-acknowledged'),
  showNotification: (request: ClientNotificationRequest) =>
    ipcRenderer.invoke('solus:show-notification', request),
  logNotificationSound: (row: NotificationSoundLog) =>
    ipcRenderer.send('solus:log-notification-sound', row),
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
  setQuoteContext: (tabId: string | null) =>
    ipcRenderer.send('solus:set-quote-context', tabId),
  onQuoteSelection: subscribeQuoteSelection,
  onAskSelectionInNewSession: subscribeAskSelectionInNewSession,
  onOpenSelectedLink: subscribeOpenSelectedLink,
  /** A location the app was asked to open from outside the renderer — today a
   *  notification click; the payload is a serialized route. */
  onOpenRoute: subscribeOpenRoute,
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
  uplinkDeleteManagedHost: (hostId: string) => ipcRenderer.invoke('solus:uplink-delete-managed-host', hostId),
  uplinkCreateManagedHost: (organizationId: string, options: { label?: string; spec?: ManagedHostSpecRequest }) => ipcRenderer.invoke('solus:uplink-create-managed-host', organizationId, options),
  uplinkReadAccount: () => ipcRenderer.invoke('solus:uplink-read-account'),
  uplinkRemoveHost: (hostId: string) => ipcRenderer.invoke('solus:uplink-remove-host', hostId),
  uplinkRenameHost: (hostId: string, label: string) => ipcRenderer.invoke('solus:uplink-rename-host', hostId, label),
  accountSettingsGet: () => ipcRenderer.invoke('solus:account-settings-get'),
  accountSettingsPatch: (request: AccountSettingsPatchRequest) => ipcRenderer.invoke('solus:account-settings-patch', request),
  accountSettingsDelete: () => ipcRenderer.invoke('solus:account-settings-delete'),
  accountAgentProfileGet: () => ipcRenderer.invoke('solus:account-agent-profile-get'),
  accountAgentProfilePatch: (request: AccountAgentProfilePatchRequest) => ipcRenderer.invoke('solus:account-agent-profile-patch', request),
  accountAgentProfileDelete: () => ipcRenderer.invoke('solus:account-agent-profile-delete'),
  accountDocument: (request: AccountDocumentRequest) => ipcRenderer.invoke('solus:account-document', request),
  accountVault: () => ipcRenderer.invoke('solus:account-vault'),
  accountVaultConnect: (request: VaultConnectRequest) => ipcRenderer.invoke('solus:account-vault-connect', request),
  accountVaultSaveKey: (request: VaultSaveKeyRequest) => ipcRenderer.invoke('solus:account-vault-save-key', request),
  accountVaultDisconnect: (request: VaultDisconnectRequest) => ipcRenderer.invoke('solus:account-vault-disconnect', request),
  organizationPolicyGet: (organizationId: string) => ipcRenderer.invoke('solus:organization-policy-get', organizationId),
  organizationPolicyPut: (organizationId: string, request: PolicyWriteRequest) => ipcRenderer.invoke('solus:organization-policy-put', organizationId, request),
  hostPoliciesGet: (organizationId: string) => ipcRenderer.invoke('solus:host-policies-get', organizationId),
  hostPolicyCreate: (organizationId: string, request: HostPolicyCreateRequest) => ipcRenderer.invoke('solus:host-policy-create', organizationId, request),
  hostPolicyPut: (organizationId: string, policyId: string, request: PolicyWriteRequest) =>
    ipcRenderer.invoke('solus:host-policy-put', organizationId, policyId, request),
  hostPolicyDelete: (organizationId: string, policyId: string) => ipcRenderer.invoke('solus:host-policy-delete', organizationId, policyId),
  hostPolicyAssign: (organizationId: string, hostId: string, request: HostPolicyAssignRequest) =>
    ipcRenderer.invoke('solus:host-policy-assign', organizationId, hostId, request),
  hostPolicyUnassign: (organizationId: string, hostId: string) => ipcRenderer.invoke('solus:host-policy-unassign', organizationId, hostId),
  organizationSettingsGet: (organizationId: string) => ipcRenderer.invoke('solus:organization-settings-get', organizationId),
  organizationSettingsPatch: (organizationId: string, request: OrganizationSettingsPatchRequest) =>
    ipcRenderer.invoke('solus:organization-settings-patch', organizationId, request),
  organizationInsightsSummary: (organizationId: string, filter: OrganizationInsightsFilter) =>
    ipcRenderer.invoke('solus:organization-insights-summary', organizationId, filter),
  organizationInsightsTurns: (organizationId: string, request: OrganizationInsightsPageRequest) =>
    ipcRenderer.invoke('solus:organization-insights-turns', organizationId, request),
  organizationInsightsTrace: (organizationId: string, request: OrganizationInsightsTraceRequest) =>
    ipcRenderer.invoke('solus:organization-insights-trace', organizationId, request),
  uplinkIssueEnrollmentTicket: () => ipcRenderer.invoke('solus:uplink-enrollment-ticket'),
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
  takeLinkComputerRequest: () => ipcRenderer.invoke('solus:take-link-computer-request'),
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

// The main window keeps HTML fullscreen inside itself for the browser pane, so
// main makes the window fullscreen for the app's own elements, such as a chat
// video. A reload or a renderer crash never reports the old document's exit,
// so each document starts out reported as not fullscreen.
let isAppFullscreen = false
ipcRenderer.send('solus:html-fullscreen', false)
document.addEventListener('fullscreenchange', () => {
  const next = isAppFullscreenElement(document.fullscreenElement)
  if (next === isAppFullscreen) return
  isAppFullscreen = next
  ipcRenderer.send('solus:html-fullscreen', next)
})
