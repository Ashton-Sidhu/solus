


const LOCAL_PREFIX = 'local '

export function isLocalSymbol(symbol: string): boolean {
  return symbol.startsWith(LOCAL_PREFIX)
}

function descriptorsOf(symbol: string): string {
  if (isLocalSymbol(symbol)) return ''
  let cursor = 0
  for (let part = 0; part < 4; part++) {
    const next = symbol.indexOf(' ', cursor)
    if (next === -1) return ''
    cursor = next + 1
  }
  return symbol.slice(cursor)
}

interface LastDescriptor {
  start: number
  name: string
}

function lastDescriptorOf(descriptors: string): LastDescriptor | null {
  if (!descriptors) return null
  let end = descriptors.length
  if (descriptors.endsWith('().')) end -= 3
  else if (descriptors.endsWith(')') || descriptors.endsWith(']')) {
    const open = descriptors.endsWith(')') ? '(' : '['
    const start = descriptors.lastIndexOf(open)
    if (start === -1) return null
    return { start, name: unescapeName(descriptors.slice(start + 1, end - 1)) }
  } else end -= 1
  let start = end
  let inEscape = false
  while (start > 0) {
    const char = descriptors[start - 1]!
    if (char === '`') inEscape = !inEscape
    else if (!inEscape && (char === '/' || char === '#' || char === '.' || char === ':' || char === '!' || char === ')' || char === ']')) break
    start--
  }
  return { start, name: unescapeName(descriptors.slice(start, end)) }
}

export function symbolDisplayName(symbol: string): string {
  return lastDescriptorOf(descriptorsOf(symbol))?.name ?? ''
}

export function symbolOwnerName(symbol: string): string {
  const descriptors = descriptorsOf(symbol)
  const last = lastDescriptorOf(descriptors)
  if (!last || last.start === 0) return ''
  const owner = lastDescriptorOf(descriptors.slice(0, last.start))
  if (!owner || /\.d?\.?ts$/.test(owner.name)) return ''
  return owner.name
}

function unescapeName(name: string): string {
  if (name.length >= 2 && name.startsWith('`') && name.endsWith('`')) {
    return name.slice(1, -1).replaceAll('``', '`')
  }
  return name
}
