export function stringHash(text: string): number {
  let hash = 5381
  for (let index = text.length; index > 0; ) {
    hash = (hash * 33) ^ text.charCodeAt(--index)
  }
  return (hash & 0xbfffffff) | ((hash >>> 1) & 0x40000000)
}
