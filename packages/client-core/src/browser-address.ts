
const NON_WEB_SCHEME = /^(?:about|blob|data|javascript|mailto|sms|tel|vbscript|view-source):/i

export function addressProblem(input: string): string | null {
  const address = input.trim()
  const scheme = /^[a-z][a-z\d+.-]*:/i.exec(address)?.[0]
  if (!scheme) return null
  const rest = address.slice(scheme.length)
  const isWeb = !NON_WEB_SCHEME.test(scheme) && /^(?:\/\/|\d*(?:[/?#]|$))/.test(rest)
  return isWeb ? null : `${scheme} is not a web address.`
}

export function navigableAddress(input: string): string {
  const address = input.trim()
  if (!address || /^[a-z][a-z\d+.-]*:\/\//i.test(address)) return address
  const loopback = /^(?:localhost|127(?:\.\d{1,3}){3}|\[::1\])(?::\d+)?(?:[/?#]|$)/i.test(address)
  return `${loopback ? 'http' : 'https'}://${address}`
}
