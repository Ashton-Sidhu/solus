import { createUpdateFolder } from '@solus/client-core/background-updates'
import type { Message } from '@solus/contracts/types'
import { untrack } from 'svelte'
import {
  buildTurns,
  emptyGrouping,
  finishGrouping,
  groupInto,
  opensSegment,
  resumeGrouping,
  reuseGroupedItems,
  runContinuesBefore,
  withoutProviderRoundTrips,
  type GroupedItem,
  type Grouping,
  type Turn,
} from './turns'
import { childRequests } from '../agent-conversation/lib/agent-conversation'
import { messageTurnIds } from './transcript-navigation'
import { artifactRevisions, reuseArtifactRevisions, type ArtifactRevision } from './artifact-revisions'

const NO_KEPT_TURN_IDS: ReadonlyMap<string, string> = new Map()
const NO_JOINED_TURN_IDS: ReadonlyMap<string, string> = new Map()

function turnIdsKeptFrom(continued: TranscriptSegment | undefined, turns: Turn[]): ReadonlyMap<string, string> {
  if (!continued) return NO_KEPT_TURN_IDS
  const before = continued.turns
  const known = continued.keptTurnIds ?? NO_KEPT_TURN_IDS
  const offset = turns.length - before.length
  if (offset < 0) return NO_KEPT_TURN_IDS
  const kept = new Map<string, string>()
  for (let index = 0; index < before.length; index++) {
    const built = turns[offset + index].id
    const id = before[index].id
    if (index > 0 && (known.get(built) ?? built) !== id) return NO_KEPT_TURN_IDS
    if (built !== id) kept.set(built, id)
  }
  return kept
}

class TranscriptSegment {
  private readonly head: Grouping = $derived.by(() => {
    const grouping = emptyGrouping()
    groupInto(grouping, this.messages, 0, this.messages.length - 1)
    return grouping
  })

  readonly grouped: GroupedItem[] = $derived.by(() => {
    const grouping = resumeGrouping(this.head)
    groupInto(grouping, this.messages, this.messages.length - 1, this.messages.length)
    const next = reuseGroupedItems(finishGrouping(grouping), this.previousGrouped)
    this.previousGrouped = next
    return next
  })

  private readonly live: boolean = $derived.by(() => this.isLive(this))

  readonly turns: Turn[] = $derived.by(() => {
    const turns = buildTurns(this.grouped, { running: this.live })
    if (!this.keptTurnIds) {
      this.keptTurnIds = untrack(() => turnIdsKeptFrom(this.continued, turns))
      this.continued = undefined
    }
    if (this.keptTurnIds.size) for (const turn of turns) turn.id = this.keptTurnIds.get(turn.id) ?? turn.id
    return turns
  })

  private previousArtifacts: ArtifactRevision[] = []
  readonly artifacts: ArtifactRevision[] = $derived.by(() => {
    this.previousArtifacts = reuseArtifactRevisions(artifactRevisions(this.messages), this.previousArtifacts)
    return this.previousArtifacts
  })

  readonly requests = $derived.by(() => childRequests(this.messages))

  readonly turnIdByMessage: Map<string, string> = $derived(messageTurnIds(this.turns))

  constructor(
    readonly messages: Message[],
    private readonly isLive: (segment: TranscriptSegment) => boolean,
    public previousGrouped: GroupedItem[] = [],
    public keptTurnIds?: ReadonlyMap<string, string>,
    private continued?: TranscriptSegment,
  ) {}
}

function sameMessages(a: readonly Message[], b: readonly Message[], start: number, end: number): boolean {
  if (a.length !== end - start) return false
  for (let i = 0; i < a.length; i++) if (a[i] !== b[start + i]) return false
  return true
}

const segmentStarts = new WeakMap<Message, boolean>()
function startsSegment(message: Message): boolean {
  let starts = segmentStarts.get(message)
  if (starts === undefined) {
    starts = untrack(() => opensSegment(message))
    segmentStarts.set(message, starts)
  }
  return starts
}

function isProviderSwitch(message: Message): boolean {
  return message.activity?.kind === 'agent_switched'
}

function keptOnAppend(segments: TranscriptSegment[]): number {
  let from = segments.length - 1
  if (!isProviderSwitch(segments[from].messages[segments[from].messages.length - 1])) return from
  while (from > 0 && segments[from].messages.every(isProviderSwitch)) from--
  return from
}

export class TranscriptTurns {
  private previousSegments: TranscriptSegment[] = []
  private previousRows: Message[] = []
  private appendedFrom = -1

  private rows(source: Message[]): Message[] {
    const length = source.length
    const first = source[0]
    const last = source[length - 1]
    const rows = untrack(() => {
      const previous = this.previousRows
      const added = length - previous.length
      this.appendedFrom = -1
      if (added >= 0 && previous.length > 0) {
        if (first === previous[0] && source[previous.length - 1] === previous[previous.length - 1]) {
          this.appendedFrom = previous.length
          const next = previous.slice()
          for (let i = previous.length; i < length; i++) next.push(source[i])
          return next
        }
        if (last === previous[previous.length - 1] && source[added] === previous[0]) {
          const head: Message[] = []
          for (let i = 0; i < added; i++) head.push(source[i])
          return head.concat(previous)
        }
      }
      return source.slice()
    })
    this.previousRows = rows
    return rows
  }

  readonly segments: TranscriptSegment[] = $derived.by(() => {
    const rows = this.rows(this.messages())
    const previous = this.previousSegments
    const kept = this.appendedFrom >= 0 && previous.length > 0 ? untrack(() => keptOnAppend(previous)) : 0
    const recut = kept > 0
      ? previous.slice(kept).flatMap((segment) => segment.messages).concat(rows.slice(this.appendedFrom))
      : rows
    const messages = untrack(() => withoutProviderRoundTrips(recut))
    const previousByFirst = new Map<Message, TranscriptSegment>()
    for (let i = kept; i < previous.length; i++) previousByFirst.set(previous[i].messages[0], previous[i])
    const segments: TranscriptSegment[] = previous.slice(0, kept)
    const first = this.appendedFrom < 0 ? previous[0] : undefined
    const firstStart = first ? messages.indexOf(first.messages[0]) : -1
    let start = 0
    const close = (end: number) => {
      if (end <= start) return
      const prior = previousByFirst.get(messages[start])
      if (prior && sameMessages(prior.messages, messages, start, end)) segments.push(prior)
      else {
        const continued = first && firstStart > start && firstStart < end && sameMessages(first.messages, messages, firstStart, end)
          ? first : undefined
        segments.push(new TranscriptSegment(messages.slice(start, end), this.isLive, prior?.previousGrouped, prior?.keptTurnIds, continued))
      }
      start = end
    }
    for (let i = 1; i < messages.length; i++) if (startsSegment(messages[i])) close(i)
    close(messages.length)
    if (segments.length === previous.length && segments.every((segment, index) => segment === previous[index])) return previous
    this.previousSegments = segments
    return segments
  })

  private previousLive = new Set<TranscriptSegment>()
  private readonly liveSegments: Set<TranscriptSegment> = $derived.by(() => {
    const live = new Set<TranscriptSegment>()
    if (this.running()) {
      for (let i = this.segments.length - 1; i >= 0; i--) {
        const segment = this.segments[i]
        live.add(segment)
        if (!runContinuesBefore(segment.grouped)) break
      }
    }
    const previous = this.previousLive
    if (live.size === previous.size && [...live].every((segment) => previous.has(segment))) return previous
    this.previousLive = live
    return live
  })

  readonly builtTurns: Turn[] = $derived(this.segments.flatMap((segment) => segment.turns))
  private readonly foldUpdates = createUpdateFolder<Message>()
  readonly turns: Turn[] = $derived.by(() => this.foldsUpdates() ? this.foldUpdates(this.builtTurns) : this.builtTurns)
  private readonly joinedTurnIds: ReadonlyMap<string, string> = $derived(this.turns === this.builtTurns ? NO_JOINED_TURN_IDS
    : new Map(this.turns.flatMap((turn) => turn.parts?.map((part) => [part.id, turn.id] as const) ?? [])))

  readonly requests = $derived(this.segments.flatMap((segment) => segment.requests))

  private segmentByMessage = new Map<string, TranscriptSegment>()
  private indexedSegments = new Set<TranscriptSegment>()
  readonly messageTurns: { get(messageId: string): string | undefined } = $derived.by(() => {
    const segments = this.segments
    untrack(() => {
      const current = new Set(segments)
      for (const segment of this.indexedSegments) {
        if (current.has(segment)) continue
        for (const message of segment.messages) {
          if (this.segmentByMessage.get(message.id) === segment) this.segmentByMessage.delete(message.id)
        }
        this.indexedSegments.delete(segment)
      }
      for (const segment of segments) {
        if (this.indexedSegments.has(segment)) continue
        for (const message of segment.messages) this.segmentByMessage.set(message.id, segment)
        this.indexedSegments.add(segment)
      }
    })
    return {
      get: (messageId) => {
        const turnId = this.segmentByMessage.get(messageId)?.turnIdByMessage.get(messageId)
        return turnId && (this.joinedTurnIds.get(turnId) ?? turnId)
      },
    }
  })

  constructor(
    private readonly messages: () => Message[],
    private readonly running: () => boolean,
    private readonly foldsUpdates: () => boolean = () => false,
  ) {}

  private isLive = (segment: TranscriptSegment): boolean => this.liveSegments.has(segment)
}
