import type { PullRequest } from './providers'

interface Entry {
  link: { repository: string }
  key: string
  known?: Pick<PullRequest, 'headRef' | 'baseRef' | 'stack'> & { isFork: boolean }
}

interface Layer<T> {
  entry: T
  depth: number
}

interface Chain<T> {
  kind: 'native' | 'derived'
  layers: Layer<T>[]
}

function nativeChains<T extends Entry>(entries: T[]): Chain<T>[] {
  const native = new Map<string, Layer<T>[]>()
  for (const entry of entries) {
    const stack = entry.known?.stack
    if (!stack) continue
    const key = `${entry.link.repository}#${stack.number}`
    const layers = native.get(key) ?? []
    layers.push({ entry, depth: stack.position })
    native.set(key, layers)
  }
  return [...native.values()].map(layers => ({
    kind: 'native', layers: layers.sort((a, b) => a.depth - b.depth).map((layer, index) => ({ ...layer, depth: index + 1 })),
  }))
}

export function pullRequestChains<T extends Entry>(entries: T[]): Chain<T>[] {
  const chains = nativeChains(entries)
  const eligible = entries.filter(entry => entry.known && !entry.known.stack)
  const heads = new Map<string, T[]>()
  for (const entry of eligible) {
    if (entry.known!.isFork) continue
    const key = `${entry.link.repository}:${entry.known!.headRef}`
    heads.set(key, [...(heads.get(key) ?? []), entry])
  }
  const children = new Map<string, T[]>()
  const hasParent = new Set<string>()
  for (const entry of eligible) {
    const parents = heads.get(`${entry.link.repository}:${entry.known!.baseRef}`)
    if (parents?.length !== 1 || parents[0]!.key === entry.key) continue
    const parent = parents[0]!.key
    children.set(parent, [...(children.get(parent) ?? []), entry])
    hasParent.add(entry.key)
  }
  const placed = new Set<string>()
  for (const root of entries.filter(entry => !entry.known?.stack)) {
    if (hasParent.has(root.key)) continue
    const layers: Layer<T>[] = []
    const pending: Layer<T>[] = [{ entry: root, depth: 1 }]
    for (let layer = pending.pop(); layer; layer = pending.pop()) {
      if (placed.has(layer.entry.key)) continue
      placed.add(layer.entry.key)
      layers.push(layer)
      const below = children.get(layer.entry.key) ?? []
      for (let index = below.length - 1; index >= 0; index--) {
        pending.push({ entry: below[index]!, depth: layer.depth + 1 })
      }
    }
    chains.push({ kind: 'derived', layers })
  }
  for (const entry of eligible) {
    if (!placed.has(entry.key)) chains.push({ kind: 'derived', layers: [{ entry, depth: 1 }] })
  }
  return chains
}
