import type { AppCaller, AppLogLine, AppSpan } from '@solus/contracts/apps'


export interface AppCallFacts {
  callId: string
  appId: string
  appSlug: string
  appVersion: number
  organizationId: string
  operation: string
  operationKind: 'query' | 'mutation' | 'workflow'
  caller: AppCaller
  startedAt: number
}

export interface AppCallEnd {
  endedAt: number
  error?: { message: string; stack: string | null }
  resultBytes: number | null
}

export interface AppCallTelemetry {
  traceId: string | null
  spanId: string | null
  log(line: AppLogLine): void
  work(span: AppSpan): void
  end(end: AppCallEnd): void
}

export type AppTelemetry = (facts: AppCallFacts) => AppCallTelemetry

const NO_TELEMETRY: AppCallTelemetry = { traceId: null, spanId: null, log: () => {}, work: () => {}, end: () => {} }

let telemetry: AppTelemetry | null = null

export function setAppTelemetry(next: AppTelemetry | null): void {
  telemetry = next
}

export function startAppCallTelemetry(facts: AppCallFacts): AppCallTelemetry {
  if (!telemetry) return NO_TELEMETRY
  try {
    return telemetry(facts)
  } catch {
    return NO_TELEMETRY
  }
}
