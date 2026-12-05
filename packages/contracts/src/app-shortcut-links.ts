import { hostAddressOf, isAccountSubject, parseAppLink, type AppShortcutOffer, type AppShortcutTarget } from './app-shortcuts'


const APP_SHORTCUT_LINK = /^solus:\/\/app-shortcut\/([A-Za-z0-9_-]{1,128})\/([A-Za-z0-9_-]{1,128})(?:\?([^#]*))?$/
const LINK_LABEL = /^[^\p{Cc}\p{Cf}\p{Zl}\p{Zp}]{1,80}$/u
const SHORTCUT_LINK_PARAMS = new Set(['address', 'account', 'name'])
const MAX_LINK_LENGTH = 2048

export interface AppShortcutLink {
  target: AppShortcutTarget
  name: string | null
  offer: AppShortcutOffer
}

export function appShortcutLinkOf(link: AppShortcutLink): string | null {
  const query = new URLSearchParams()
  if (link.offer.address) query.set('address', link.offer.address)
  if (link.offer.account) query.set('account', link.offer.account)
  if (link.name && LINK_LABEL.test(link.name)) query.set('name', link.name)
  const search = query.toString()
  const value = `solus://app-shortcut/${link.target.host}/${link.target.appId}${search ? `?${search}` : ''}`
  return parseAppShortcutLink(value) ? value : null
}

export function parseAppShortcutLink(value: string): AppShortcutLink | null {
  if (value.length > MAX_LINK_LENGTH) return null
  const match = APP_SHORTCUT_LINK.exec(value)
  if (!match) return null
  const query = new URLSearchParams(match[3] ?? '')
  const keys = [...query.keys()]
  if (keys.some((key) => !SHORTCUT_LINK_PARAMS.has(key)) || new Set(keys).size !== keys.length) return null
  const rawAddress = query.get('address')
  const account = query.get('account')
  const name = query.get('name')
  const address = rawAddress === null ? null : hostAddressOf(rawAddress)
  if (rawAddress !== null && !address) return null
  if (account !== null && !isAccountSubject(account)) return null
  if (name !== null && !LINK_LABEL.test(name)) return null
  return { target: { host: match[1], appId: match[2] }, name, offer: { address, account } }
}

export type AppLinkAction =
  | { kind: 'open'; target: AppShortcutTarget }
  | ({ kind: 'add-shortcut' } & AppShortcutLink)

export function parseAppLinkAction(value: string): AppLinkAction | null {
  const target = parseAppLink(value)
  if (target) return { kind: 'open', target }
  const link = parseAppShortcutLink(value)
  return link ? { kind: 'add-shortcut', ...link } : null
}
