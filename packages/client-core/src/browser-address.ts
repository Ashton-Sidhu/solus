

const NON_WEB_SCHEME = /^(?:about|blob|data|javascript|mailto|sms|tel|vbscript|view-source):/i
const SEARCH_URL = 'https://www.google.com/search?q='
export const ADDRESS_SUGGESTION_DELAY_MS = 30

function isSearch(address: string): boolean {
  if (/\s/.test(address)) return true
  if (/^[a-z][a-z\d+.-]*:\/\//i.test(address)) return false
  const host = address.split(/[/?#]/, 1)[0] ?? ''
  if (/^localhost$/i.test(host) || /^\[[\da-f:.]+\](?::\d+)?$/i.test(host) || /:\d+$/.test(host)) return false
  return !/^[^.]+(?:\.[^.]+)+$/.test(host)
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
