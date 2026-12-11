import type { Profiler } from 'node:inspector'
import { isAbsolute } from 'node:path'
import type { HostCpuHotspot } from '@solus/contracts/host-resources'

const MAX_HOTSPOTS = 5
const IDLE_NAMES = new Set(['(idle)', '(root)', '(program)'])

function placeOf(frame: Profiler.ProfileNode['callFrame']): string | null {
  if (!frame.url) return null
  const file = frame.url.split(/[\\/]/).at(-1)
  return `${file}:${frame.lineNumber + 1}`
}

function isSolusCode(frame: Profiler.ProfileNode['callFrame']): boolean {
  return (frame.url.startsWith('file:') || isAbsolute(frame.url)) && !frame.url.includes('node_modules')
}

function solusCaller(leaf: Profiler.ProfileNode, nodes: Map<number, Profiler.ProfileNode>, parents: Map<number, number>): Profiler.ProfileNode {
  let caller: Profiler.ProfileNode | undefined = leaf
  while (caller && !isSolusCode(caller.callFrame)) caller = nodes.get(parents.get(caller.id) ?? -1)
  return caller ?? leaf
}

export function cpuHotspots(profile: Profiler.Profile, windowMs: { startedAt: number; endedAt: number }): HostCpuHotspot[] {
  const nodes = new Map(profile.nodes.map((node) => [node.id, node]))
  const parents = new Map<number, number>()
  for (const node of profile.nodes) for (const child of node.children ?? []) parents.set(child, node.id)
  const totals = new Map<string, HostCpuHotspot>()
  const samples = profile.samples ?? []
  const deltas = profile.timeDeltas ?? []
  let at = profile.startTime / 1_000
  for (let index = 0; index < samples.length; index++) {
    const spentMs = (deltas[index + 1] ?? 0) / 1_000
    at += (deltas[index] ?? 0) / 1_000
    if (at < windowMs.startedAt || at > windowMs.endedAt) continue
    const leaf = nodes.get(samples[index]!)
    if (!leaf || IDLE_NAMES.has(leaf.callFrame.functionName)) continue
    const frame = solusCaller(leaf, nodes, parents).callFrame
    const place = placeOf(frame)
    const leafName = leaf.callFrame.functionName || '(anonymous)'
    const name = frame.functionName || '(anonymous)'
    const key = `${name}\0${place}\0${leafName}`
    const spot = totals.get(key) ?? { name, place, inside: leafName === name ? null : leafName, durationMs: 0 }
    spot.durationMs += spentMs
    totals.set(key, spot)
  }
  return [...totals.values()]
    .sort((a, b) => b.durationMs - a.durationMs)
    .slice(0, MAX_HOTSPOTS)
    .map((spot) => ({ ...spot, durationMs: Math.round(spot.durationMs) }))
    .filter((spot) => spot.durationMs > 0)
}
