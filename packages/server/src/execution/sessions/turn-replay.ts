import type { NormalizedEvent } from '@solus/contracts/types'

export function turnReplay(events: readonly NormalizedEvent[]): NormalizedEvent[] {
  const latestThoughts = new Map<string, { event: Extract<NormalizedEvent, { type: 'thinking' }>; text: string; merged: boolean }>()
  for (const event of events) {
    if (event.type !== 'thinking' || event.state !== 'update' || !event.thoughtId) continue
    const prior = latestThoughts.get(event.thoughtId)
    if (event.delta && prior) {
      latestThoughts.set(event.thoughtId, { event, text: prior.text + (event.text ?? ''), merged: true })
    } else {
      latestThoughts.set(event.thoughtId, { event, text: event.text ?? '', merged: !!event.delta })
    }
  }
  const replay: NormalizedEvent[] = []
  for (const event of events) {
    if (event.type !== 'thinking' || event.state !== 'update' || !event.thoughtId) {
      replay.push(event)
      continue
    }
    const latest = latestThoughts.get(event.thoughtId)
    if (!latest) continue
    latestThoughts.delete(event.thoughtId)
    if (!latest.merged && latest.event === event) {
      replay.push(event)
    } else {
      const consolidated: Extract<NormalizedEvent, { type: 'thinking' }> = { ...latest.event, text: latest.text }
      delete consolidated.delta
      replay.push(consolidated)
    }
  }
  return replay
}
