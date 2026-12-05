import type { MetricsFieldType, MetricsQuerySpec, MetricsResultColumn } from '@solus/contracts/observability-types'
import { rangeCondition, type ResolvedRange, type TimeRange } from './time-range'







export const EXPLORE_ROW_LIMIT = 500

export const TURN_SELECT_COLUMNS = [
  'span_id',
  'trace_id',
  'session_id',
  'started_at',
  'duration_ms',
  'status',
  'model',
  'provider',
  'origin',
  'prompt',
  'prompt_source',
  'issue',
  'cost_usd',
  'input_tokens',
  'output_tokens',
  'tool_call_count',
] as const

const TURN_COLUMN_TYPES = {
  span_id: 'string',
  trace_id: 'string',
  session_id: 'string',
  started_at: 'number',
  duration_ms: 'duration',
  status: 'string',
  model: 'string',
  provider: 'string',
  origin: 'string',
  prompt: 'string',
  prompt_source: 'string',
  issue: 'string',
  cost_usd: 'number',
  input_tokens: 'number',
  output_tokens: 'number',
  tool_call_count: 'number',
} satisfies Record<(typeof TURN_SELECT_COLUMNS)[number], MetricsFieldType>

export const TURN_LISTING_COLUMNS: MetricsResultColumn[] = TURN_SELECT_COLUMNS.map((name) => ({
  name,
  type: TURN_COLUMN_TYPES[name],
}))

export function defaultExploreSql(range: TimeRange): string {
  return [
    `select ${TURN_SELECT_COLUMNS.join(', ')}`,
    'from turns',
    `where ${rangeCondition(range)}`,
    'order by started_at desc',
  ].join('\n')
}

export function sessionTurnsSql(sessionId: string, range: TimeRange): string {
  return [
    `select ${TURN_SELECT_COLUMNS.join(', ')}`,
    'from turns',
    `where session_id = '${sessionId.replace(/'/g, "''")}'`,
    `  and ${rangeCondition(range)}`,
    'order by started_at desc',
  ].join('\n')
}

export function taskTurnsSql(taskId: string, range: TimeRange): string {
  return [
    `select ${TURN_SELECT_COLUMNS.join(', ')}`,
    'from turns',
    `where issue_id = '${taskId.replace(/'/g, "''")}'`,
    `  and ${rangeCondition(range)}`,
    'order by started_at desc',
  ].join('\n')
}

export function turnVolumeSpec(window: ResolvedRange): MetricsQuerySpec {
  return {
    timeRange: { from: window.from, to: window.to },
    filters: [{ field: 'kind', op: 'eq', value: 'turn' }],
    limit: EXPLORE_ROW_LIMIT,
    orderBy: [{ field: 'started_at', dir: 'desc' }],
  }
}

export interface InsightsPreset {
  id: string
  label: string
  description: string
  form: 'sql' | 'nl'
  text: string
}

export function sqlPresets(range: TimeRange): InsightsPreset[] {
  const within = rangeCondition(range)
  return [
    {
      id: 'turn-time-by-model',
      label: 'Turn time by model',
      description: 'Average and slowest turn duration for each model in the selected range',
      form: 'sql',
      text: [
        'select model,',
        '       count(*) as turns,',
        '       round(avg(duration_ms) / 1000.0, 2) as avg_seconds,',
        '       round(max(duration_ms) / 1000.0, 2) as slowest_seconds',
        'from turns',
        `where ${within} and duration_ms is not null`,
        'group by model',
        'order by turns desc',
      ].join('\n'),
    },
    {
      id: 'where-time-goes',
      label: 'Where time goes',
      description: 'Duration share by event kind across the selected range',
      form: 'sql',
      text: [
        'select kind,',
        '       count(*) as events,',
        '       round(sum(duration_ms) / 1000.0, 2) as total_seconds',
        'from events',
        `where ${within}`,
        'group by kind',
        'order by total_seconds desc',
      ].join('\n'),
    },
    {
      id: 'slowest-tools',
      label: 'Slowest tools',
      description: 'Tools ranked by total time spent, with call counts',
      form: 'sql',
      text: [
        'select tool,',
        '       count(*) as calls,',
        '       round(avg(duration_ms) / 1000.0, 2) as avg_seconds,',
        '       round(sum(duration_ms) / 1000.0, 2) as total_seconds',
        'from events',
        `where ${within} and kind = 'tool_call'`,
        'group by tool',
        'order by total_seconds desc',
      ].join('\n'),
    },
    {
      id: 'tool-time-by-model',
      label: 'Tool time by model',
      description:
        'Time each model spends in tools — read straight off turns, no join needed',
      form: 'sql',
      text: [
        'select model,',
        '       count(*) as turns,',
        '       round(avg(tool_time_ms) / 1000.0, 2) as avg_tool_seconds,',
        '       round(sum(tool_time_ms) / 1000.0, 2) as total_tool_seconds',
        'from turns',
        `where ${within} and tool_time_ms is not null`,
        'group by model',
        'order by total_tool_seconds desc',
      ].join('\n'),
    },
    {
      id: 'cost-by-project',
      label: 'Cost by project',
      description: 'Measured spend per project directory (Codex reports none)',
      form: 'sql',
      text: [
        'select project_root,',
        '       count(*) as turns,',
        '       round(sum(cost_usd), 2) as spend_usd',
        'from turns',
        `where ${within} and cost_usd is not null`,
        'group by project_root',
        'order by spend_usd desc',
      ].join('\n'),
    },
    {
      id: 'agent-spend-by-service',
      label: 'Agent spend by service',
      description: 'Ephemeral agent runs by owning subsystem — where the background spend goes',
      form: 'sql',
      text: [
        'select service,',
        '       count(*) as runs,',
        '       round(avg(duration_ms) / 1000.0, 2) as avg_seconds,',
        '       round(sum(duration_ms) / 1000.0, 2) as total_seconds',
        'from events',
        `where ${within} and kind = 'agent_run'`,
        'group by service',
        'order by total_seconds desc',
      ].join('\n'),
    },
  ]
}

export const NL_PRESETS: InsightsPreset[] = [
  {
    id: 'nl-slowest',
    label: 'Slowest turns',
    description: 'Which turns took longest?',
    form: 'nl',
    text: 'Which turns took the longest?',
  },
  {
    id: 'nl-spend',
    label: 'Spend by model',
    description: 'How much did each model cost?',
    form: 'nl',
    text: 'How much did each model cost?',
  },
  {
    id: 'nl-waiting',
    label: 'Time waiting on me',
    description: 'How long did turns spend waiting for a permission decision?',
    form: 'nl',
    text: 'How much time did turns spend waiting on permission decisions?',
  },
]

export function presetsFor(
  form: 'sql' | 'nl',
  range: TimeRange,
): InsightsPreset[] {
  return form === 'sql' ? sqlPresets(range) : NL_PRESETS
}

export type GeneratedQuery =
  | { kind: 'explore' }
  | { kind: 'session'; sessionId: string }
  | { kind: 'task'; taskId: string }
  | { kind: 'preset'; presetId: string }

export function generatedSql(query: GeneratedQuery, range: TimeRange): string | null {
  if (query.kind === 'explore') return defaultExploreSql(range)
  if (query.kind === 'session') return sessionTurnsSql(query.sessionId, range)
  if (query.kind === 'task') return taskTurnsSql(query.taskId, range)
  return sqlPresets(range).find((preset) => preset.id === query.presetId)?.text ?? null
}
