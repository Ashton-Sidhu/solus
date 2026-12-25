import { keysIn } from '@solus/contracts/keys'

export const NATIVE_ONLY_SOLUS_METHODS = [
  'getPlatform',
  'getPathForFile',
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
  'writeClipboardText',
  'readPastedClipboardImage',
  'rendererReady',
  'rendererMounted',
  'accountState',
  'accountSignIn',
  'accountCancelSignIn',
  'accountSignOut',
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


export type NativeOnlySolusMethod = (typeof NATIVE_ONLY_SOLUS_METHODS)[number]

export function mergeNativeOnlySolusApi<TransportApi extends object, NativeApi extends object>(
  transportApi: TransportApi,
  nativeApi: NativeApi,
  nativeMethods: readonly string[] = NATIVE_ONLY_SOLUS_METHODS,
): TransportApi & Partial<NativeApi> {
  const nativeMethodsApi: Partial<NativeApi> = {}
  for (const method of keysIn(nativeApi)) {
    if (nativeMethods.includes(method)) nativeMethodsApi[method] = nativeApi[method]
  }
  return { ...transportApi, ...nativeMethodsApi }
}

declare const window: { solus?: object }

export function installWindowSolusApi<Api extends object>(api: Api): void {
  window.solus = api
}
