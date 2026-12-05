export const SPAN_KINDS = {
  turn: 'turn',
  setup: 'setup',
  thinking: 'thinking',
  responseStream: 'response_stream',
  toolCall: 'tool_call',
  toolInput: 'tool_input',
  toolExecution: 'tool_execution',
  permissionWait: 'permission_wait',
  questionWait: 'question_wait',
  contextCompaction: 'context_compaction',
  queueWait: 'queue_wait',
  rateLimitWait: 'rate_limit_wait',
  turnSettlement: 'turn_settlement',
  backgroundTask: 'background_task',
  agentRun: 'agent_run',
  browserLoad: 'browser_load',
  browserCapture: 'browser_capture',
  appCall: 'app_call',
  appRun: 'app_run',
  appWork: 'app_work',
  integrationCall: 'integration_call',
  internalDispatchStep: 'internal.dispatch_step',
  internalRpc: 'internal.rpc',
  internalIndexerSweep: 'internal.indexer_sweep',
  internalWorktreeOp: 'internal.worktree_op',
} as const

export type SpanKind = (typeof SPAN_KINDS)[keyof typeof SPAN_KINDS]

export const SPAN_SERVICES = {
  sessions: 'solus.sessions',
  textGeneration: 'solus.text-generation',
  reviewGuide: 'solus.review-guide',
  reviewLens: 'solus.review-lens',
  subagents: 'solus.subagents',
  automations: 'solus.automations',
  indexer: 'solus.indexer',
  rpc: 'solus.rpc',
  git: 'solus.git',
  insights: 'solus.insights',
  browser: 'solus.browser',
  apps: 'solus.apps',
} as const

export type SpanService = (typeof SPAN_SERVICES)[keyof typeof SPAN_SERVICES]

export const SPAN_ATTRS = {
  kind: 'solus.kind',
  service: 'solus.service',
  status: 'solus.status',
  sessionId: 'solus.session_id',
  provider: 'solus.provider',
  model: 'solus.model',
  projectRoot: 'solus.project_root',
  origin: 'solus.origin',
  userId: 'solus.user_id',
  userEmail: 'solus.user_email',
  organizationId: 'solus.organization_id',
} as const

export const LOG_EVENT_ATTRS = {
  marker: 'solus.log_event',
  level: 'log.level',
  tag: 'solus.log_tag',
  file: 'code.filepath',
} as const

export function isLogEventMetadataAttr(key: string): boolean {
  return Object.values(LOG_EVENT_ATTRS).some((attribute) => attribute === key)
}

export function isSpanColumnAttr(key: string): boolean {
  return key.startsWith('solus.')
}

export type SpanStatus = 'ok' | 'error' | 'interrupted' | 'unknown'

export type SpanAttributeValue = string | number | boolean
export type SpanAttributes = Record<string, SpanAttributeValue>

export interface SpanDimensions {
  sessionId?: string
  provider?: string
  model?: string
  projectRoot?: string
  origin?: string
  userId?: string
  userEmail?: string
  organizationId?: string
}

const registeredKinds = new Set<string>(Object.values(SPAN_KINDS))
const registeredServices = new Set<string>(Object.values(SPAN_SERVICES))

export function assertRegisteredSpanKind(kind: string): asserts kind is SpanKind {
  if (!registeredKinds.has(kind)) throw new Error(`Unregistered span kind: ${kind}`)
}

export function assertRegisteredSpanService(service: string): asserts service is SpanService {
  if (!registeredServices.has(service)) throw new Error(`Unregistered span service: ${service}`)
}
