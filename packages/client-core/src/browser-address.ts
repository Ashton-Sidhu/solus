

const NON_WEB_SCHEME = /^(?:about|blob|data|javascript|mailto|sms|tel|vbscript|view-source):/i
const SEARCH_URL = 'https://www.google.com/search?q='
export const ADDRESS_SUGGESTION_DELAY_MS = 30

const IPV4 = /^(?:25[0-5]|2[0-4]\d|1?\d?\d)(?:\.(?:25[0-5]|2[0-4]\d|1?\d?\d)){3}$/
// `react@v18.2`, `django==4.2.x`, `node:22.1-alpine`: two or more parts, then an optional prerelease or build.
const PINNED_VERSION = /[@:=][~^<>=]*v?\d+(?:\.(?:\d+|x))+(?:[-+]|$)/i

function isSearch(address: string): boolean {
  if (/\s/.test(address)) return true
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(address)) return false
  // `@scope/name`: a URL has a user name before its `@`.
  if (address.startsWith('@')) return true
  const authority = address.split(/[/?#]/, 1)[0] ?? ''
  if (/^localhost$/i.test(authority) || /^\[[\da-f:.]+\](?::\d+)?$/i.test(authority) || /:\d+$/.test(authority)) return false
  const at = authority.lastIndexOf('@')
  const host = authority.slice(at + 1)
  if (at > 0 && authority.slice(0, at).includes(':')) return false
  if (IPV4.test(host)) return false
  if (PINNED_VERSION.test(authority.slice(Math.max(at, 0)))) return true
  if (at === -1 && /^\d+(?:\.\d+){1,3}$/.test(host)) return !URL.canParse(`http://${host}`)
  // No top-level domain starts with a digit, but the last part of a version such as `python3.12` does.
  return !/^[^.]+(?:\.[^.]+)*\.[^.\d][^.]*$/.test(host)
}

export function addressProblem(input: string): string | null {
  const address = input.trim()
  if (isSearch(address)) return null
  const scheme = /^[a-z][a-z\d+.-]*:/i.exec(address)?.[0]
  if (!scheme) return null
  const rest = address.slice(scheme.length)
  const isWeb = !NON_WEB_SCHEME.test(scheme) && /^(?:\/\/|\d*(?:[/?#]|$))/.test(rest)
  return isWeb ? null : `${scheme} is not a web address.`
}

export function navigableAddress(input: string): string {
  const address = input.trim()
  if (!address || /^[a-z][a-z\d+.-]*:\/\//i.test(address)) return address
  if (isSearch(address)) return `${SEARCH_URL}${encodeURIComponent(address)}`
  const loopback = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(address)
  return `${loopback ? 'http' : 'https'}://${address}`
}
