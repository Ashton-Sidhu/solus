import { splitSpanTexts, type LogEventRow, type SpanRow } from '../../data/insights/span-table'
import { LOCAL_ORGANIZATION_ID } from '../../admission/principal'
import { machineKind } from '../../host/machine-kind'
import { sessionCloudCopyRefusal } from '../../host/policy/host-policy-store'
import { appendDelivery } from '../delivery-queue'
import type { InsightsMirrorPayload } from '../runner-protocol'


export interface InsightsPolicy {
  syncAllInsights(organizationId: string): boolean | null
  optedIn(organizationId: string): boolean
  attached(organizationId: string): boolean
}

let policy: InsightsPolicy = { syncAllInsights: () => null, optedIn: () => false, attached: () => false }

export function useInsightsPolicy(next: InsightsPolicy): void {
  policy = next
}

export function insightsEligible(organizationId: string): boolean {
  if (organizationId === LOCAL_ORGANIZATION_ID) return false
  if (machineKind() === 'cloud' && policy.attached(organizationId)) return true
  if (policy.syncAllInsights(organizationId) === true) return true
  return policy.optedIn(organizationId)
}

type TurnSpans = InsightsMirrorPayload['spans']

const OPEN_TURN_LIMIT = 200
const openTurns = new Map<string, { organizationId: string; actorUserId: string; spans: TurnSpans }>()
const sentTurns = new Set<string>()

function sendTurn(traceId: string): number {
  const turn = openTurns.get(traceId)
  if (!turn) return 0
  openTurns.delete(traceId)
  sentTurns.add(traceId)
  if (sentTurns.size > OPEN_TURN_LIMIT) sentTurns.delete(sentTurns.values().next().value!)
  return appendDelivery({ organizationId: turn.organizationId, actorUserId: turn.actorUserId }, 'insights', [{ key: traceId, payload: { spans: turn.spans } }]).count
}

type WireSpan = TurnSpans[number]['span']

function mirroredSpan(span: SpanRow, organizationId: string): WireSpan {
  const stored = splitSpanTexts(span.attrs)
  if (stored.texts.length === 0) return span
  if (sessionCloudCopyRefusal(organizationId)) return { ...span, attrs: stored.attrs }
  return { ...span, attrs: stored.attrs, texts: Object.fromEntries(stored.texts.map(({ name, text }) => [name, text])) }
}

export async function mirrorInsightSpan(span: SpanRow, events: LogEventRow[], eventIds: number[]): Promise<number> {
  const organizationId = span.organizationId
  if (!span.sessionId || !organizationId || !insightsEligible(organizationId)) return 0
  const entry = {
    span: mirroredSpan(span, organizationId),
    events: events.map((event, index) => ({ ...event, eventId: eventIds[index] })),
  }
  const turn = openTurns.get(span.traceId) ?? { organizationId, actorUserId: span.userId ?? '', spans: [] }
  turn.spans.push(entry)
  openTurns.set(span.traceId, turn)
  if (!span.parentSpanId || sentTurns.has(span.traceId)) return sendTurn(span.traceId)
  if (openTurns.size > OPEN_TURN_LIMIT) return sendTurn(openTurns.keys().next().value!)
  return 0
}

export function resetInsightMirrorForTests(): void {
  openTurns.clear()
  sentTurns.clear()
}
