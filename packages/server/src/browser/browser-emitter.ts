import {
  snapshotViewportLabel,
  type BrowserPage,
  type BrowserWebVitals,
} from '@solus/contracts/browser-types'
import { SPAN_KINDS, SPAN_SERVICES, type SpanAttributes, type SpanStatus } from '../data/insights/registries'
import { browserUrlForLog } from './surface-driver'


export interface BrowserSpan {
  kind: typeof SPAN_KINDS.browserLoad | typeof SPAN_KINDS.browserCapture
  name: string
  service: typeof SPAN_SERVICES.browser
  startedAt: number
  endedAt: number
  status: SpanStatus
  attrs: SpanAttributes
  dimensions: { projectRoot?: string }
}

export type BrowserSpanRecorder = (span: BrowserSpan) => void

let recorder: BrowserSpanRecorder | null = null

export function setBrowserSpanRecorder(next: BrowserSpanRecorder | null): void {
  recorder = next
}

function emit(input: {
  kind: typeof SPAN_KINDS.browserLoad | typeof SPAN_KINDS.browserCapture
  page: BrowserPage
  startedAt: number
  endedAt: number
  status: SpanStatus
  attrs: SpanAttributes
}): void {
  if (!recorder || input.page.loginOnly || input.page.temporaryId) return
  recorder({
    kind: input.kind,
    name: input.page.label,
    service: SPAN_SERVICES.browser,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    status: input.status,
    attrs: input.attrs,
    dimensions: dimensionsFor(input.page),
  })
}

function pageAttributes(page: BrowserPage): SpanAttributes {
  const attrs: SpanAttributes = {
    url: browserUrlForLog(page.url),
    viewport: snapshotViewportLabel(page.viewport),
    hostKind: page.hostKind,
  }
  if (page.viewport.presetId) attrs.preset = page.viewport.presetId
  if (page.target.kind === 'url') {
    if (page.target.branch) attrs.branch = page.target.branch
    if (page.target.worktreePath) attrs.worktree = page.target.worktreePath
  }
  return attrs
}

function dimensionsFor(page: BrowserPage): { projectRoot?: string } {
  const projectRoot = page.target.kind === 'url' ? page.target.projectRoot : undefined
  return projectRoot ? { projectRoot } : {}
}

export function emitBrowserLoad(input: {
  page: BrowserPage
  startedAt: number
  endedAt: number
  problem?: string
}): void {
  const attrs = pageAttributes(input.page)
  if (input.problem) attrs.problem = input.problem
  emit({
    kind: SPAN_KINDS.browserLoad,
    page: input.page,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    status: input.problem ? 'error' : 'ok',
    attrs,
  })
}

export interface BrowserCaptureSpanInput {
  page: BrowserPage
  startedAt: number
  endedAt: number
  vitals?: BrowserWebVitals
  elementCount?: number
  consoleErrorCount?: number
  attachedTo?: string
}

export function emitBrowserCapture(input: BrowserCaptureSpanInput): void {
  const attrs = pageAttributes(input.page)
  if (input.elementCount !== undefined) attrs.elementCount = input.elementCount
  if (input.consoleErrorCount !== undefined) attrs.consoleErrorCount = input.consoleErrorCount
  if (input.attachedTo) attrs.attachedTo = input.attachedTo
  const vitals = input.vitals
  if (vitals) {
    if (vitals.ttfbMs !== undefined) attrs.ttfbMs = vitals.ttfbMs
    if (vitals.fcpMs !== undefined) attrs.fcpMs = vitals.fcpMs
    if (vitals.lcpMs !== undefined) attrs.lcpMs = vitals.lcpMs
    if (vitals.cls !== undefined) attrs.cls = vitals.cls
    if (vitals.domContentLoadedMs !== undefined) attrs.domContentLoadedMs = vitals.domContentLoadedMs
    if (vitals.loadMs !== undefined) attrs.loadMs = vitals.loadMs
  }
  emit({
    kind: SPAN_KINDS.browserCapture,
    page: input.page,
    startedAt: input.startedAt,
    endedAt: input.endedAt,
    status: 'ok',
    attrs,
  })
}
