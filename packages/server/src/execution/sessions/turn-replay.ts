import type { NormalizedEvent } from '@solus/contracts/types'

export function turnReplay(events: readonly NormalizedEvent[]): NormalizedEvent[] {
  const latestThoughts = new Map<string, NormalizedEvent>()
  for (const event of events) if (event.type === 'thinking' && event.state === 'update' && event.thoughtId) latestThoughts.set(event.thoughtId, event)
  const replay: NormalizedEvent[] = []
  for (const event of events) {
    if (event.type !== 'thinking' || event.state !== 'update' || !event.thoughtId) {
      replay.push(event)
      continue
    }
    const latest = latestThoughts.get(event.thoughtId)
    if (!latest) continue
    latestThoughts.delete(event.thoughtId)
    replay.push(latest === event ? event : { ...latest })
  }
  return replay
}
