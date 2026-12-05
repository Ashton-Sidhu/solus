import { SpanStatusCode, type AttributeValue, type HrTime } from '@opentelemetry/api'
import { ExportResultCode, type ExportResult } from '@opentelemetry/core'
import type { ReadableSpan, SpanExporter } from '@opentelemetry/sdk-trace-node'
import { z } from 'zod'
import { createLogger } from '../../logger'
import {
  LOG_EVENT_ATTRS,
  SPAN_ATTRS,
  assertRegisteredSpanKind,
  assertRegisteredSpanService,
  isLogEventMetadataAttr,
  isSpanColumnAttr,
  type SpanAttributes,
  type SpanStatus,
} from '../../data/insights/registries'
import { writeSpanRecord, type LogEventRow, type OpenSpanRow, type SpanRow } from '../../data/insights/span-table'
import { mirrorInsightSpan } from '../../sync/mirror/insight-mirror'







const log = createLogger('SqliteSpanExporter', 'sqlite-exporter.ts')


const spanStatusSchema = z.enum(['ok', 'error', 'interrupted', 'unknown'])
const logLevelSchema = z.enum(['debug', 'info', 'warn', 'error'])
const namedValueSchema = z.string().min(1)
const columnValueSchema = z.union([
  z.string(),
  z.boolean(),
  z.number().refine(Number.isFinite),
])

function spanStatus(span: ReadableSpan): SpanStatus {
  const stated = spanStatusSchema.safeParse(span.attributes[SPAN_ATTRS.status])
  if (stated.success) return stated.data
  if (span.status.code === SpanStatusCode.ERROR) return 'error'
  if (span.status.code === SpanStatusCode.OK) return 'ok'
  return 'unknown'
}

function namedAttr(span: ReadableSpan, key: string): string | undefined {
  const parsed = namedValueSchema.safeParse(span.attributes[key])
  return parsed.success ? parsed.data : undefined
}

function remainingAttrs(attributes: Record<string, AttributeValue | undefined>): SpanAttributes {
  const attrs: SpanAttributes = {}
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || isSpanColumnAttr(key)) continue
    const scalar = columnValueSchema.safeParse(value)
    attrs[key] = scalar.success ? scalar.data : JSON.stringify(value)
  }
  return attrs
}

function remainingLogAttrs(attributes: Record<string, AttributeValue | undefined>): SpanAttributes {
  const attrs: SpanAttributes = {}
  for (const [key, value] of Object.entries(attributes)) {
    if (value === undefined || isLogEventMetadataAttr(key)) continue
    const scalar = columnValueSchema.safeParse(value)
    attrs[key] = scalar.success ? scalar.data : JSON.stringify(value)
  }
  return attrs
}

function dbSpanId(traceId: string, spanId: string): string {
  return traceId.startsWith(spanId) ? traceId : spanId
}

function epochMs(time: HrTime): number {
  return Math.round(time[0] * 1_000 + time[1] / 1e6)
}

export function openSpanRow(span: ReadableSpan): OpenSpanRow {
  const { traceId, spanId } = span.spanContext()
  const parentSpanId = span.parentSpanContext?.spanId
  const kind = namedAttr(span, SPAN_ATTRS.kind) ?? ''
  const service = namedAttr(span, SPAN_ATTRS.service) ?? ''
  assertRegisteredSpanKind(kind)
  assertRegisteredSpanService(service)
  return {
    spanId: dbSpanId(traceId, spanId),
    parentSpanId: parentSpanId ? dbSpanId(traceId, parentSpanId) : undefined,
    traceId,
    kind,
    name: span.name,
    service,
    sessionId: namedAttr(span, SPAN_ATTRS.sessionId),
    provider: namedAttr(span, SPAN_ATTRS.provider),
    model: namedAttr(span, SPAN_ATTRS.model),
    projectRoot: namedAttr(span, SPAN_ATTRS.projectRoot),
    origin: namedAttr(span, SPAN_ATTRS.origin),
    userId: namedAttr(span, SPAN_ATTRS.userId),
    userEmail: namedAttr(span, SPAN_ATTRS.userEmail),
    organizationId: namedAttr(span, SPAN_ATTRS.organizationId),
    startedAt: epochMs(span.startTime),
    attrs: remainingAttrs(span.attributes),
  }
}

function spanRow(span: ReadableSpan): SpanRow {
  const open = openSpanRow(span)
  return {
    ...open,
    endedAt: Math.max(open.startedAt, epochMs(span.endTime)),
    status: spanStatus(span),
  }
}

function logEventRows(span: ReadableSpan): LogEventRow[] {
  const { traceId, spanId } = span.spanContext()
  const storedSpanId = dbSpanId(traceId, spanId)
  const rows: LogEventRow[] = []
  for (const event of span.events) {
    const attributes = event.attributes ?? {}
    if (attributes[LOG_EVENT_ATTRS.marker] !== true) continue
    const level = logLevelSchema.safeParse(attributes[LOG_EVENT_ATTRS.level])
    const tag = namedValueSchema.safeParse(attributes[LOG_EVENT_ATTRS.tag])
    const file = namedValueSchema.safeParse(attributes[LOG_EVENT_ATTRS.file])
    if (!level.success || !tag.success || !file.success) continue
    rows.push({
      traceId,
      spanId: storedSpanId,
      occurredAt: epochMs(event.time),
      level: level.data,
      name: event.name,
      tag: tag.data,
      file: file.data,
      attrs: remainingLogAttrs(attributes),
    })
  }
  return rows
}

interface WrittenSpan {
  row: SpanRow
  events: LogEventRow[]
  eventIds: number[]
}

export class SqliteSpanExporter implements SpanExporter {
  export(spans: ReadableSpan[], resultCallback: (result: ExportResult) => void): void {
    for (const span of spans) {
      let record: WrittenSpan
      try {
        const row = spanRow(span)
        const events = logEventRows(span)
        record = { row, events, eventIds: writeSpanRecord(row, events) }
      } catch (error) {
        log.warn('span_write_failed', {
          spanId: span.spanContext().spanId,
          name: span.name,
          error: error instanceof Error ? error.message : String(error),
        })
        continue
      }
      mirrorInsightSpan(record.row, record.events, record.eventIds).catch((error: unknown) => {
        log.warn('span_mirror_failed', {
          spanId: record.row.spanId,
          name: span.name,
          error: error instanceof Error ? error.message : String(error),
        })
      })
    }
    resultCallback({ code: ExportResultCode.SUCCESS })
  }

  async forceFlush(): Promise<void> {}

  async shutdown(): Promise<void> {}
}
