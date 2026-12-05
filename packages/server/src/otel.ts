import { type Attributes, type Counter, type Histogram } from '@opentelemetry/api'
import { replaceOtlpSpanProcessor } from './execution/observability/tracer'

import { TELEMETRY_SHUTDOWN_TIMEOUT_MS } from './execution/observability/telemetry-shutdown'
import type { OtelActiveSignals, OtelSettings } from '@solus/contracts/types'
import { z } from 'zod'

type OtelSdk = {
  MeterProvider: typeof import('@opentelemetry/sdk-metrics').MeterProvider
  PeriodicExportingMetricReader: typeof import('@opentelemetry/sdk-metrics').PeriodicExportingMetricReader
  OTLPMetricExporter: typeof import('@opentelemetry/exporter-metrics-otlp-http').OTLPMetricExporter
  BatchSpanProcessor: typeof import('@opentelemetry/sdk-trace-node').BatchSpanProcessor
  OTLPTraceExporter: typeof import('@opentelemetry/exporter-trace-otlp-http').OTLPTraceExporter
  otelResource: typeof import('./otel-resource').otelResource
}

let sdk: OtelSdk | null = null

async function loadOtelSdk(): Promise<OtelSdk> {
  if (sdk) return sdk
  const [metrics, metricExporter, traceSdk, traceExporter, resource] = await Promise.all([
    import('@opentelemetry/sdk-metrics'),
    import('@opentelemetry/exporter-metrics-otlp-http'),
    import('@opentelemetry/sdk-trace-node'),
    import('@opentelemetry/exporter-trace-otlp-http'),
    import('./otel-resource'),
  ])
  sdk = {
    MeterProvider: metrics.MeterProvider,
    PeriodicExportingMetricReader: metrics.PeriodicExportingMetricReader,
    OTLPMetricExporter: metricExporter.OTLPMetricExporter,
    BatchSpanProcessor: traceSdk.BatchSpanProcessor,
    OTLPTraceExporter: traceExporter.OTLPTraceExporter,
    otelResource: resource.otelResource,
  }
  return sdk
}










const METRIC_EXPORT_INTERVAL_MS = 30_000
const MAX_ATTR_STRING = 2000

export type OtlpHeaders = Record<string, string>

interface SignalTarget {
  url: string
  headers: OtlpHeaders
}

interface SignalEndpoints {
  metrics: SignalTarget | null
  traces: SignalTarget | null
}

const NOTHING_EXPORTED: SignalEndpoints = { metrics: null, traces: null }

function parseHeaders(raw: string) {
  const headers: OtlpHeaders = {}
  for (const pair of raw.split(',')) {
    const index = pair.indexOf('=')
    if (index <= 0) continue
    const key = pair.slice(0, index).trim()
    const value = pair.slice(index + 1).trim()
    if (key && value) headers[key] = value
  }
  return headers
}

function environmentEndpoints(): SignalEndpoints | null {
  const base = process.env.OTEL_EXPORTER_OTLP_ENDPOINT
  const metrics = process.env.OTEL_EXPORTER_OTLP_METRICS_ENDPOINT
  const traces = process.env.OTEL_EXPORTER_OTLP_TRACES_ENDPOINT
  if (!base && !metrics && !traces) return null
  return {
    metrics: base || metrics ? { url: '', headers: {} } : null,
    traces: base || traces ? { url: '', headers: {} } : null,
  }
}

export function otelManagedByEnvironment(): boolean {
  return environmentEndpoints() !== null
}

let endpoints: SignalEndpoints = environmentEndpoints() ?? NOTHING_EXPORTED

export function otelActiveSignals(): OtelActiveSignals {
  return {
    metrics: endpoints.metrics !== null,
    traces: endpoints.traces !== null,
  }
}

export async function configureOtel(settings: OtelSettings, lockedByPolicy = false): Promise<void> {
  if (lockedByPolicy || !otelManagedByEnvironment()) {
    await shutdownOtel()
    const base = settings.endpoint.trim().replace(/\/+$/, '')
    const headers = parseHeaders(settings.headers)
    endpoints = !settings.enabled || !base
      ? NOTHING_EXPORTED
      : {
        metrics: settings.exportMetrics ? { url: `${base}/v1/metrics`, headers } : null,
        traces: settings.exportTraces ? { url: `${base}/v1/traces`, headers } : null,
      }
  }
  if (!endpoints.metrics && !endpoints.traces) {
    await replaceOtlpSpanProcessor(null)
    return
  }
  const otel = await loadOtelSdk()
  await replaceOtlpSpanProcessor(
    endpoints.traces
      ? new otel.BatchSpanProcessor(new otel.OTLPTraceExporter(exporterConfig(endpoints.traces)))
      : null,
  )
}

const stringAttributeSchema = z.string()
const scalarAttributeSchema = z.union([z.number(), z.boolean()])
const bigintAttributeSchema = z.bigint()

let meterProvider: InstanceType<OtelSdk['MeterProvider']> | null = null
const histograms = new Map<string, Histogram>()
const counters = new Map<string, Counter>()

function exporterConfig(signal: SignalTarget) {
  return signal.url ? { url: signal.url, headers: signal.headers } : undefined
}

function solusMeter(signal: SignalTarget, otel: OtelSdk) {
  if (!meterProvider) {
    meterProvider = new otel.MeterProvider({
      resource: otel.otelResource(),
      readers: [new otel.PeriodicExportingMetricReader({
        exporter: new otel.OTLPMetricExporter(exporterConfig(signal)),
        exportIntervalMillis: METRIC_EXPORT_INTERVAL_MS,
      })],
    })
  }
  return meterProvider.getMeter('solus')
}

function getHistogram(
  label: string,
  signal: SignalTarget,
  otel: OtelSdk,
): Histogram {
  let histogram = histograms.get(label)
  if (!histogram) {
    histogram = solusMeter(signal, otel).createHistogram(label, { unit: 'ms' })
    histograms.set(label, histogram)
  }
  return histogram
}

function getCounter(label: string, signal: SignalTarget, otel: OtelSdk): Counter {
  let counter = counters.get(label)
  if (!counter) {
    counter = solusMeter(signal, otel).createCounter(label)
    counters.set(label, counter)
  }
  return counter
}

function toAttributes<Data extends object>(data: Data): Attributes {
  const attributes: Attributes = {}
  for (const [key, value] of Object.entries(data)) {
    if (value == null) continue
    const stringValue = stringAttributeSchema.safeParse(value)
    const scalarValue = scalarAttributeSchema.safeParse(value)
    const bigintValue = bigintAttributeSchema.safeParse(value)
    if (stringValue.success) {
      attributes[key] = stringValue.data.length > MAX_ATTR_STRING
        ? stringValue.data.slice(0, MAX_ATTR_STRING)
        : stringValue.data
    } else if (scalarValue.success) {
      attributes[key] = scalarValue.data
    } else if (bigintValue.success) {
      attributes[key] = String(bigintValue.data)
    } else {
      try {
        attributes[key] = JSON.stringify(value).slice(0, MAX_ATTR_STRING)
      } catch {}
    }
  }
  return attributes
}

export function recordOtelDuration<Data extends object>(label: string, durationMs: number, data: Data): void {
  const signal = endpoints.metrics
  if (!signal || !sdk) return
  try {
    getHistogram(label, signal, sdk).record(durationMs, toAttributes(data))
  } catch {}
}

export function recordOtelCount<Data extends object>(label: string, data: Data): void {
  const signal = endpoints.metrics
  if (!signal || !sdk) return
  try {
    getCounter(label, signal, sdk).add(1, toAttributes(data))
  } catch {}
}

export async function shutdownOtel(): Promise<void> {
  const closing = [
    meterProvider?.shutdown(),
    replaceOtlpSpanProcessor(null),
  ]
  meterProvider = null
  histograms.clear()
  counters.clear()
  let timeout: ReturnType<typeof setTimeout> | null = null
  try {
    await Promise.race([
      Promise.all(closing),
      new Promise<void>((resolve) => {
        timeout = setTimeout(resolve, TELEMETRY_SHUTDOWN_TIMEOUT_MS)
      }),
    ])
  } catch {} finally {
    if (timeout) clearTimeout(timeout)
  }
}
