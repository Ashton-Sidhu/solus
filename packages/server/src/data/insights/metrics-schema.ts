import { bigint, defineTable, json, text } from '../../db/schema/define-table'

export const spans = defineTable('spans', {
  span_id: text({ primaryKey: true }),
  parent_span_id: text(),
  trace_id: text({ notNull: true }),
  kind: text({ notNull: true }),
  name: text({ notNull: true }),
  service: text({ notNull: true }),
  session_id: text(),
  provider: text(),
  model: text(),
  project_root: text(),
  origin: text(),
  started_at: bigint({ notNull: true }),
  ended_at: bigint(),
  duration_ms: bigint(),
  status: text({ notNull: true }),
  attrs: json({ notNull: true, default: '{}' }),
  user_id: text(),
  user_email: text(),
  organization_id: text(),
  host_id: text(),
  provider_wait_ms: bigint(),
  thinking_time_ms: bigint(),
  tool_time_ms: bigint(),
  streaming_time_ms: bigint(),
  setup_time_ms: bigint(),
  permission_wait_ms: bigint(),
  question_wait_ms: bigint(),
  compaction_time_ms: bigint(),
  queue_wait_ms: bigint(),
  rate_limit_wait_ms: bigint(),
  settlement_time_ms: bigint(),
}, {
  indexes: [
    { name: 'spans_kind_time', columns: ['kind', 'started_at'] },
    { name: 'spans_kind_name_time', columns: ['kind', 'name', 'started_at'] },
    // Covers the timing subqueries in trace-timing.ts, which run once for each thinking span.
    { name: 'spans_trace_timing', columns: ['trace_id', 'ended_at', 'started_at', 'kind', 'span_id'] },
    { name: 'spans_session', columns: ['session_id', 'started_at'], where: 'session_id IS NOT NULL' },
    { name: 'spans_time', columns: ['started_at'] },
    { name: 'spans_turn_pulled', columns: ['started_at'], where: "kind = 'turn' AND host_id IS NOT NULL" },
    { name: 'spans_turn_open', columns: ['started_at'], where: "kind = 'turn' AND ended_at IS NULL" },
  ],
})

export const spanTexts = defineTable('span_texts', {
  span_id: text({ notNull: true, references: { table: spans, column: 'span_id', onDelete: 'cascade' } }),
  name: text({ notNull: true }),
  text: text({ notNull: true }),
}, {
  primaryKey: ['span_id', 'name'],
})

export const logEvents = defineTable('log_events', {
  event_id: bigint({ primaryKey: true }),
  trace_id: text({ notNull: true }),
  span_id: text({ notNull: true, references: { table: spans, column: 'span_id', onDelete: 'cascade' } }),
  occurred_at: bigint({ notNull: true }),
  level: text({ notNull: true }),
  name: text({ notNull: true }),
  tag: text({ notNull: true }),
  file: text({ notNull: true }),
  attrs: json({ notNull: true, default: '{}' }),
}, {
  indexes: [
    { name: 'log_events_trace_time', columns: ['trace_id', 'occurred_at'] },
    { name: 'log_events_span_time', columns: ['span_id', 'occurred_at'] },
  ],
})

export const METRICS_TABLES = [spans, spanTexts, logEvents] as const
