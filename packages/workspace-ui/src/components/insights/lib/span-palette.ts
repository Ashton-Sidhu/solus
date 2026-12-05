



export const PROVIDER_WAIT_KIND = 'provider_wait'

export const PROVIDER_WAIT_EXPLANATION =
  'Time outside recorded activity. The trace does not establish whether this was inference, queueing, transport, or missing instrumentation.'

export const PROVIDER_WAIT_CAUSES = [
  'provider queueing and rate limiting outside a recorded wait',
  'inference the provider reported without start and stop boundaries',
  'transport delay between the provider and Solus',
  'work on older traces recorded before a boundary existed',
]

export const USER_WAIT_KIND = 'user_wait'

const KIND_COLORS = new Map<string, string>([
  [USER_WAIT_KIND, 'var(--solus-art-6)'],
  ['turn', 'var(--muted-foreground)'],
  [PROVIDER_WAIT_KIND, 'var(--solus-art-5)'],
  ['thinking', 'var(--solus-art-1)'],
  ['response_stream', 'var(--solus-art-2)'],
  ['tool_call', 'var(--solus-art-4)'],
  ['tool_input', 'color-mix(in oklch, var(--solus-art-4) 60%, var(--muted-foreground))'],
  ['tool_execution', 'color-mix(in oklch, var(--solus-art-4) 60%, var(--muted-foreground))'],
  ['setup', 'var(--solus-art-3)'],
  ['internal.dispatch_step', 'color-mix(in oklch, var(--solus-art-3) 60%, var(--muted-foreground))'],
  ['permission_wait', 'var(--solus-art-2)'],
  ['question_wait', 'var(--solus-art-6)'],
  ['context_compaction', 'var(--solus-art-3)'],
  ['queue_wait', 'var(--solus-art-6)'],
  ['rate_limit_wait', 'var(--solus-art-6)'],
  ['turn_settlement', 'var(--solus-art-3)'],
  ['agent_run', 'var(--solus-art-1)'],
  ['background_task', 'var(--muted-foreground)'],
])

const KIND_LABELS = new Map<string, string>([
  ['turn', 'Turn'],
  [USER_WAIT_KIND, 'Waiting on user'],
  [PROVIDER_WAIT_KIND, 'Unrecorded'],
  ['thinking', 'Thinking'],
  ['response_stream', 'Response streaming'],
  ['tool_call', 'Tool calls'],
  ['tool_input', 'Tool input'],
  ['tool_execution', 'Tool execution'],
  ['setup', 'Setup'],
  ['internal.dispatch_step', 'Dispatch steps'],
  ['permission_wait', 'Permission waits'],
  ['question_wait', 'Question waits'],
  ['context_compaction', 'Context compaction'],
  ['queue_wait', 'Queue waits'],
  ['rate_limit_wait', 'Rate-limit waits'],
  ['turn_settlement', 'Solus settlement'],
  ['agent_run', 'Agent runs'],
  ['background_task', 'Background tasks'],
])

const SERIES_COLORS = [
  'var(--solus-art-1)',
  'var(--solus-art-5)',
  'var(--solus-art-2)',
  'var(--solus-art-4)',
  'var(--solus-art-6)',
  'var(--solus-art-3)',
]

export const SERIES_COLOR_COUNT = SERIES_COLORS.length

export function colorForSeries(index: number): string {
  return SERIES_COLORS[index] ?? 'var(--muted-foreground)'
}

export function colorForKind(kind: string): string {
  return KIND_COLORS.get(kind) ?? 'var(--muted-foreground)'
}

export function labelForKind(kind: string): string {
  return KIND_LABELS.get(kind) ?? kind.replace(/^internal\./, '').replace(/_/g, ' ')
}

export function colorForStatus(status: string | null | undefined): string {
  if (status === 'error') return 'var(--failure)'
  if (status === 'interrupted') return 'var(--warning)'
  return 'var(--foreground)'
}
