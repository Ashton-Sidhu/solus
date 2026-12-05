
function quoteFontFamilyName(name: string): string {
  const bare = name.trim()
  if (bare.length === 0) return ''
  if (/^(['"]).*\1$/.test(bare)) return bare
  if (/^[a-zA-Z][a-zA-Z0-9-]*$/.test(bare)) return bare
  return `"${bare.replaceAll('"', '')}"`
}

export function cssFontFamilies(input: string): string | null {
  const families = input
    .split(',')
    .map(quoteFontFamilyName)
    .filter((name) => name.length > 0)
  return families.length > 0 ? families.join(', ') : null
}

export function customFamilyStack(family: string, fallbackStack: string): string {
  const list = cssFontFamilies(family)
  return list === null ? fallbackStack : `${list}, ${fallbackStack}`
}
