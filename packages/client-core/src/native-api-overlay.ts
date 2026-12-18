import { keysIn } from '@solus/contracts/keys'
import { RPC_INVOKE_METHODS } from '@solus/contracts/rpc'

const RPC_METHODS = new Set<string>(RPC_INVOKE_METHODS)

export const NATIVE_ONLY_SOLUS_METHODS = [
  'isVisible',
  'getPlatform',
  'getPathForFile',
  'readAttachmentBytes',
  'prepareFileDrag',
  'showLocalFileCopy',
  'downloadHostAsset',
  'startFileDrag',
  'getLocalConnection',
  'setLocalHostEnabled',
  'openExternal',
  'serverForwardStart',
  'serverForwardStop',
  'serverForwardList',
  'showSystemAlert',
  'setNeedsYouBadge',
  'onSystemAlertClick',
  'logShareDialog',
  'setQuoteContext',
  'onQuoteSelection',
  'onAskSelectionInNewSession',
  'onOpenSelectedLink',
  'setContextMenuItems',
  'onContextMenuItem',
  'onThemeChange',
  'onWindowShown',
  'onWindowHidden',
  'setZoomFactor',
  'allowSessionWindow',
  'revealSessionWindow',
  'rendererReady',
  'rendererMounted',
  'accountState',
  'accountSignIn',
  'accountCancelSignIn',
  'accountSignOut',
  'accountRetryVerify',
  'onAccountStateChange',
  'cloudAddress',
  'setCloudAddress',
  'onCloudAddressChange',
  'uplinkListDirectory',
  'accountAccessToken',
  'accountSettingsGet',
  'accountSettingsPatch',
  'accountSettingsDelete',
  'accountAgentProfileGet',
  'accountAgentProfilePatch',
  'accountAgentProfileDelete',
  'accountDocument',
  'accountVault',
  'accountVaultConnect',
  'accountVaultSaveKey',
  'accountVaultDisconnect',
  'organizationPolicyGet',
  'organizationPolicyPut',
  'hostPoliciesGet',
  'organizationHostsGet',
  'hostPolicyCreate',
  'hostPolicyPut',
  'hostPolicyDelete',
  'hostPolicyAssign',
  'hostPolicyUnassign',
  'organizationGet',
  'organizationPatch',
  'serviceInstallationsGet',
  'serviceInstallationPatch',
  'serviceInstallationRevoke',
  'serviceInstallationRunsGet',
  'organizationInsightsSummary',
  'organizationInsightsTurns',
  'organizationInsightsTurn',
  'updateStatus',
  'checkForUpdate',
  'downloadUpdate',
  'restartToUpdate',
  'setUpdateAutoDownload',
  'onUpdateStatusChange',
  'appShortcuts',
  'addAppShortcut',
  'removeAppShortcut',
  'openAppWindow',
  'onAppShortcutOffer',
  'requestWorkspace',
  'onWorkspaceRequest',
  'onAppShortcutsChanged',
  'setAppMenuBarPage',
  'setAppWindowIcon',
  'appDesktopCall',
  'onAppDesktopEvent',
  'appPermissions',
  'setAppPermission',
  'forgetApp',
  'onAppPermissionsChanged',
] as const


const CLIENT_LOCAL_RPC_METHODS = new Set<string>(['isVisible', 'openExternal'])

export type NativeOnlySolusMethod = (typeof NATIVE_ONLY_SOLUS_METHODS)[number]

export function mergeNativeOnlySolusApi<TransportApi extends object, NativeApi extends object>(
  transportApi: TransportApi,
  nativeApi: NativeApi,
  nativeMethods: readonly string[] = NATIVE_ONLY_SOLUS_METHODS,
): TransportApi & Partial<NativeApi> {
  const nativeMethodsApi: Partial<NativeApi> = {}
  for (const method of keysIn(nativeApi)) {
    if (nativeMethods.includes(method) && (!RPC_METHODS.has(method) || CLIENT_LOCAL_RPC_METHODS.has(method))) nativeMethodsApi[method] = nativeApi[method]
  }
  return { ...transportApi, ...nativeMethodsApi }
}

declare const window: { solus?: object }

export function installWindowSolusApi<Api extends object>(api: Api): void {
  try {
    window.solus = api
    if (window.solus === api) return
  } catch {}

  try {
    Object.defineProperty(window, 'solus', {
      value: api,
      configurable: true,
      writable: true,
    })
    if (window.solus === api) return
  } catch {}

  const existing = window.solus
  if (existing) {
    for (const [key, value] of Object.entries(api)) {
      try {
        Object.defineProperty(existing, key, {
          value,
          configurable: true,
          writable: true,
        })
      } catch {}
    }
    const installedStart = Object.entries(existing).find(([key]) => key === 'start')?.[1]
    const apiStart = Object.entries(api).find(([key]) => key === 'start')?.[1]
    if (installedStart === apiStart) return
  }

  throw new Error('Unable to install WS-backed Solus API')
}
