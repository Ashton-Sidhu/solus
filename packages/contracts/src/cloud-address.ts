
export const DEFAULT_CLOUD_ORIGIN = 'https://app.solus.sh'

export type CloudAddressRefusal = 'empty' | 'not-a-url' | 'not-https' | 'has-credentials' | 'has-path'

export type CloudAddressParse =
  | { ok: true; origin: string }
  | { ok: false; refusal: CloudAddressRefusal }

const LOOPBACK_HOSTNAMES = new Set(['localhost', '127.0.0.1', '[::1]'])

export function parseCloudAddress(input: string): CloudAddressParse {
  const text = input.trim()
  if (!text) return { ok: false, refusal: 'empty' }
  let url: URL
  try {
    url = new URL(/^[a-z][a-z0-9+.-]*:\/\//i.test(text) ? text : `https://${text}`)
  } catch {
    return { ok: false, refusal: 'not-a-url' }
  }
  if (!url.hostname) return { ok: false, refusal: 'not-a-url' }
  if (url.protocol !== 'https:' && !(url.protocol === 'http:' && LOOPBACK_HOSTNAMES.has(url.hostname))) {
    return { ok: false, refusal: 'not-https' }
  }
  if (url.username || url.password) return { ok: false, refusal: 'has-credentials' }
  if (url.pathname !== '/' || url.search || url.hash) return { ok: false, refusal: 'has-path' }
  return { ok: true, origin: url.origin }
}

export function cloudAddressRefusalText(refusal: CloudAddressRefusal): string {
  switch (refusal) {
    case 'empty':
      return 'Enter the address of your Solus Cloud, for example https://solus.example.com.'
    case 'not-a-url':
      return 'This is not an address. Enter one like https://solus.example.com.'
    case 'not-https':
      return 'The address must start with https://. Only an address on this device (localhost) can use http://.'
    case 'has-credentials':
      return 'Remove the user name and password from the address.'
    case 'has-path':
      return 'Enter only the address, with nothing after it, for example https://solus.example.com.'
  }
}

export function cloudUnreachableText(origin: string): string {
  return `Could not reach Solus Cloud at ${origin.replace(/^https?:\/\//, '')}. Check the address and your connection, then try again.`
}

export type CloudAddressSource = 'default' | 'setting' | 'environment'

export interface CloudAddressState {
  origin: string
  source: CloudAddressSource
}

export function resolveCloudAddress(sources: { environment?: string | null; setting?: string | null }): CloudAddressState {
  const environment = sources.environment?.trim()
  if (environment) {
    const parsed = parseCloudAddress(environment)
    if (!parsed.ok) throw new Error(`SOLUS_CLOUD_URL is not a Solus Cloud address. ${cloudAddressRefusalText(parsed.refusal)}`)
    return { origin: parsed.origin, source: 'environment' }
  }
  const setting = sources.setting ? parseCloudAddress(sources.setting) : null
  if (setting?.ok && setting.origin !== DEFAULT_CLOUD_ORIGIN) return { origin: setting.origin, source: 'setting' }
  return { origin: DEFAULT_CLOUD_ORIGIN, source: 'default' }
}

export type CloudAddressChangeRefusal =
  | CloudAddressRefusal
  | 'signed-in'
  | 'environment'
  | 'not-saved'

export type CloudAddressChange =
  | { ok: true; address: CloudAddressState }
  | { ok: false; refusal: CloudAddressChangeRefusal }

export function cloudAddressChangeRefusalText(refusal: CloudAddressChangeRefusal): string {
  switch (refusal) {
    case 'signed-in':
      return 'Sign out to change the address.'
    case 'environment':
      return 'The SOLUS_CLOUD_URL environment variable sets this address. Start Solus without it to change the address here.'
    case 'not-saved':
      return 'This device could not save the address. Try again.'
    default:
      return cloudAddressRefusalText(refusal)
  }
}
