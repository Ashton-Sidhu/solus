import { randomBytes } from 'node:crypto'
import { createRequire } from 'node:module'
import {
  SpanKind as OtelSpanKind,
  SpanStatusCode,
  context,
  type Context,
  type HrTime,
  type Span,
  type Tracer,
} from '@opentelemetry/api'
import type {
  IdGenerator,
  ReadableSpan,
  Span as RecordingSpan,
  SpanProcessor,
} from '@opentelemetry/sdk-trace-node'
import { createLogger } from '../../logger'
import { appVersion } from '../../platform/paths'
import {
  SPAN_ATTRS,
  SPAN_KINDS,
  type SpanAttributes,
  type SpanDimensions,
  type SpanKind,
  type SpanService,
  type SpanStatus,
} from '../../data/insights/registries'
import { updateOpenSpan, writeOpenSpan } from '../../data/insights/span-table'
import { openSpanRow, SqliteSpanExporter } from './sqlite-exporter'

const log = createLogger('Tracer', 'tracer.ts')









class SolusIdGenerator implements IdGenerator {
  private lastSpanId = ''

  generateSpanId = (): string => {
    this.lastSpanId = randomBytes(8).toString('hex')
    return this.lastSpanId
  }

  generateTraceId = (): string => {
    const head = this.lastSpanId || randomBytes(8).toString('hex')
    return head + randomBytes(8).toString('hex')
  }
}

class TraceSinks implements SpanProcessor {
  private otlp: SpanProcessor | null = null
  private readonly openTurns = new Map<string, RecordingSpan>()

  constructor(private readonly record: SpanProcessor) {}

  rewriteOpenTurn(spanId: string): void {
    const span = this.openTurns.get(spanId)
    if (!span) return
    try {
      updateOpenSpan(openSpanRow(span))
    } catch (error) {
      log.warn('open_span_update_failed', {
        spanId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  replaceOtlpProcessor(processor: SpanProcessor | null): SpanProcessor | null {
    const previous = this.otlp
    this.otlp = processor
    return previous
  }

  onStart(span: RecordingSpan, parentContext: Context): void {
    this.record.onStart(span, parentContext)
    this.otlp?.onStart(span, parentContext)
    if (span.attributes[SPAN_ATTRS.kind] !== SPAN_KINDS.turn) return
    this.openTurns.set(span.spanContext().spanId, span)
    try {
      writeOpenSpan(openSpanRow(span))
    } catch (error) {
      log.warn('open_span_write_failed', {
        spanId: span.spanContext().spanId,
        error: error instanceof Error ? error.message : String(error),
      })
    }
  }

  onEnd(span: ReadableSpan): void {
    this.openTurns.delete(span.spanContext().spanId)
    this.record.onEnd(span)
    this.otlp?.onEnd(span)
  }

  async forceFlush(): Promise<void> {
    await Promise.all([this.record.forceFlush(), this.otlp?.forceFlush()])
  }

  async shutdown(): Promise<void> {
    await Promise.all([this.record.shutdown(), this.otlp?.shutdown()])
  }
}

interface TraceRuntime {
  contextHooks: typeof import('@opentelemetry/context-async-hooks')
  sdkTrace: typeof import('@opentelemetry/sdk-trace-node')
  resources: typeof import('@opentelemetry/resources')
}

function loadTraceRuntime(): TraceRuntime {
  try {
    return {
      contextHooks: require('@opentelemetry/context-async-hooks'),
      sdkTrace: require('@opentelemetry/sdk-trace-node'),
      resources: require('@opentelemetry/resources'),
    }
  } catch {
    const req = createRequire(import.meta.url)
    return {
      contextHooks: req('@opentelemetry/context-async-hooks'),
      sdkTrace: req('@opentelemetry/sdk-trace-node'),
      resources: req('@opentelemetry/resources'),
    }
  }
}

let sinks: TraceSinks | null = null
let pendingOtlp: SpanProcessor | null = null
let tracer: Tracer | null = null

function solusTracer(): Tracer {
  if (!tracer) {
    const { contextHooks, sdkTrace, resources } = loadTraceRuntime()
    context.setGlobalContextManager(new contextHooks.AsyncLocalStorageContextManager().enable())
    sinks = new TraceSinks(new sdkTrace.SimpleSpanProcessor(new SqliteSpanExporter()))
    if (pendingOtlp) {
      sinks.replaceOtlpProcessor(pendingOtlp)
      pendingOtlp = null
    }
    tracer = new sdkTrace.BasicTracerProvider({
      resource: resources.resourceFromAttributes({
        'service.name': 'solus',
        'service.version': appVersion(),
      }),
      idGenerator: new SolusIdGenerator(),
      sampler: new sdkTrace.AlwaysOnSampler(),
      spanProcessors: [sinks],
    }).getTracer('solus')
  }
  return tracer
}

export async function replaceOtlpSpanProcessor(processor: SpanProcessor | null): Promise<void> {
  if (!sinks) {
    const previous = pendingOtlp
    pendingOtlp = processor
    await previous?.shutdown()
    return
  }
  await sinks.replaceOtlpProcessor(processor)?.shutdown()
}

function epochTime(ms: number): HrTime {
  return [Math.floor(ms / 1_000), Math.round((ms % 1_000) * 1e6)]
}

function dimensionAttributes(dimensions: SpanDimensions | undefined): SpanAttributes {
  const attributes: SpanAttributes = {}
  if (!dimensions) return attributes
  if (dimensions.sessionId) attributes[SPAN_ATTRS.sessionId] = dimensions.sessionId
  if (dimensions.provider) attributes[SPAN_ATTRS.provider] = dimensions.provider
  if (dimensions.model) attributes[SPAN_ATTRS.model] = dimensions.model
  if (dimensions.projectRoot) attributes[SPAN_ATTRS.projectRoot] = dimensions.projectRoot
  if (dimensions.origin) attributes[SPAN_ATTRS.origin] = dimensions.origin
  if (dimensions.userId) attributes[SPAN_ATTRS.userId] = dimensions.userId
  if (dimensions.userEmail) attributes[SPAN_ATTRS.userEmail] = dimensions.userEmail
  if (dimensions.organizationId) attributes[SPAN_ATTRS.organizationId] = dimensions.organizationId
  return attributes
}

export interface StartSolusSpanInput {
  kind: SpanKind
  name: string
  service: SpanService
  startedAt: number
  attrs?: SpanAttributes
  dimensions?: SpanDimensions
  parent?: Context
  isClientRequest?: boolean
}

export function startSolusSpan(input: StartSolusSpanInput): Span {
  return solusTracer().startSpan(
    input.name,
    {
      startTime: epochTime(input.startedAt),
      kind: input.isClientRequest ? OtelSpanKind.CLIENT : OtelSpanKind.INTERNAL,
      attributes: {
        [SPAN_ATTRS.kind]: input.kind,
        [SPAN_ATTRS.service]: input.service,
        ...dimensionAttributes(input.dimensions),
        ...input.attrs,
      },
    },
    input.parent ?? context.active(),
  )
}

export function w3cTraceparent(span: Span): string {
  const { traceId, spanId } = span.spanContext()
  return `00-${traceId}-${spanId}-01`
}

export function updateOpenTurn(span: Span, input: { attrs?: SpanAttributes; dimensions?: SpanDimensions }): void {
  span.setAttributes({ ...dimensionAttributes(input.dimensions), ...input.attrs })
  sinks?.rewriteOpenTurn(span.spanContext().spanId)
}

export interface EndSolusSpanInput {
  endedAt: number
  status: SpanStatus
  attrs?: SpanAttributes
  dimensions?: SpanDimensions
}

export function endSolusSpan(span: Span, input: EndSolusSpanInput): void {
  span.setAttributes({
    ...dimensionAttributes(input.dimensions),
    ...input.attrs,
    [SPAN_ATTRS.status]: input.status,
  })
  span.setStatus({
    code: input.status === 'error'
      ? SpanStatusCode.ERROR
      : input.status === 'ok'
        ? SpanStatusCode.OK
        : SpanStatusCode.UNSET,
  })
  span.end(epochTime(input.endedAt))
}
