export interface AddressParts {
  scheme: string
  host: string
  path: string
  secure: boolean
}

export function addressParts(url: string): AddressParts {
  const unparsed: AddressParts = { scheme: '', host: url, path: '', secure: false }
  let parsed: URL
  try {
    parsed = new URL(url)
  } catch {
    return unparsed
  }
  if (parsed.protocol !== 'http:' && parsed.protocol !== 'https:') return unparsed
  return {
    scheme: `${parsed.protocol}//`,
    host: parsed.host,
    path: `${parsed.pathname}${parsed.search}${parsed.hash}`,
    secure: parsed.protocol === 'https:',
  }
}
