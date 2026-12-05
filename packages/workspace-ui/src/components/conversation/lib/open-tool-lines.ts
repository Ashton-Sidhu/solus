import { SvelteSet } from 'svelte/reactivity'
import type { TranscriptDisclosure } from './transcript-disclosure.svelte'

const groupsByDisclosure = new WeakMap<TranscriptDisclosure, Map<string, SvelteSet<string>>>()

export function toolGroupKey(firstToolId: string | undefined): string {
  return `tools:${firstToolId}`
}

export function openToolLines(disclosure: TranscriptDisclosure, groupKey: string): SvelteSet<string> {
  let groups = groupsByDisclosure.get(disclosure)
  if (!groups) groupsByDisclosure.set(disclosure, (groups = new Map()))
  let lines = groups.get(groupKey)
  if (!lines) groups.set(groupKey, (lines = new SvelteSet()))
  return lines
}

export function openToolLine(disclosure: TranscriptDisclosure, groupKey: string, toolId: string): void {
  disclosure.forKey(groupKey).expanded = true
  openToolLines(disclosure, groupKey).add(toolId)
}
