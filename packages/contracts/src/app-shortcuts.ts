
export interface AppShortcutTarget {
  host: string
  appId: string
}

export interface AppWindowRequest extends AppShortcutTarget {
  name: string
  offer?: AppShortcutOffer
  page?: 'menubar'
}

export interface AppShortcutOffer {
  address: string | null
  account: string | null
}

export interface AppShortcutRequest extends AppWindowRequest {
  iconPng: ArrayBuffer
  iconKey: string
}

export function appShortcutIconKey(icon: { iconHash: string | null; monogram: string; hue: number }): string {
  return icon.iconHash ? `svg:${icon.iconHash}` : `monogram:${icon.monogram}:${icon.hue}`
}

const APP_LINK = /^solus:\/\/app\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})\/?$/
const ACCOUNT_SUBJECT = /^[A-Za-z0-9._:@|+=-]{1,255}$/

export function isAccountSubject(value: string): boolean {
  return ACCOUNT_SUBJECT.test(value)
}

export function appLinkOf(target: AppShortcutTarget): string {
  return `solus://app/${target.host}/${target.appId}`
}

export function parseAppLink(value: string): AppShortcutTarget | null {
  const match = APP_LINK.exec(value)
  return match ? { host: match[1], appId: match[2] } : null
}

export function hostAddressOf(value: string): string | null {
  let url: URL
  try {
    url = new URL(value)
  } catch {
    return null
  }
  if (url.protocol !== 'http:' && url.protocol !== 'https:') return null
  return url.origin === value ? value : null
}

export function isAppShortcutTarget(target: AppShortcutTarget): boolean {
  return parseAppLink(appLinkOf(target)) !== null
}

export function isSameAppShortcutTarget(a: AppShortcutTarget, b: AppShortcutTarget): boolean {
  return a.host === b.host && a.appId === b.appId
}

export interface AppShortcutView extends AppShortcutTarget {
  name: string
  iconKey: string
  isOutdated: boolean
}

export type AppShortcutRemoval =
  | { launcher: 'trashed' }
  | { launcher: 'removed' }
  | { launcher: 'kept'; launcherPath: string }

const APP_WINDOW_HOST_PARAM = 'app-window-host'
const APP_WINDOW_APP_PARAM = 'app-window-app'
const APP_WINDOW_NAME_PARAM = 'app-window-name'
const APP_WINDOW_OFFER_PARAM = 'app-window-offer'
const APP_WINDOW_ADDRESS_PARAM = 'app-window-address'
const APP_WINDOW_ACCOUNT_PARAM = 'app-window-account'
const APP_WINDOW_PAGE_PARAM = 'app-window-page'

export function appWindowSearch(request: AppWindowRequest): URLSearchParams {
  const search = new URLSearchParams([
    [APP_WINDOW_HOST_PARAM, request.host],
    [APP_WINDOW_APP_PARAM, request.appId],
    [APP_WINDOW_NAME_PARAM, request.name],
  ])
  if (request.offer) {
    search.set(APP_WINDOW_OFFER_PARAM, '1')
    if (request.offer.address) search.set(APP_WINDOW_ADDRESS_PARAM, request.offer.address)
    if (request.offer.account) search.set(APP_WINDOW_ACCOUNT_PARAM, request.offer.account)
  }
  if (request.page) search.set(APP_WINDOW_PAGE_PARAM, request.page)
  return search
}

export function appWindowRequestOf(search: string): AppWindowRequest | null {
  const params = new URLSearchParams(search)
  const host = params.get(APP_WINDOW_HOST_PARAM)
  const appId = params.get(APP_WINDOW_APP_PARAM)
  if (!host || !appId || !isAppShortcutTarget({ host, appId })) return null
  const request: AppWindowRequest = { host, appId, name: params.get(APP_WINDOW_NAME_PARAM) ?? '' }
  if (params.get(APP_WINDOW_PAGE_PARAM) === 'menubar') request.page = 'menubar'
  if (params.get(APP_WINDOW_OFFER_PARAM) === '1') {
    const address = params.get(APP_WINDOW_ADDRESS_PARAM)
    const account = params.get(APP_WINDOW_ACCOUNT_PARAM)
    request.offer = {
      address: address ? hostAddressOf(address) : null,
      account: account && isAccountSubject(account) ? account : null,
    }
  }
  return request
}

export type AppWindowWorkspaceRequest =
  | { kind: 'browser'; url: string }
  | { kind: 'add-host'; address: string | null }
  | { kind: 'account' }
