import { bigint, defineTable, json, text } from '../../db/schema/define-table'


const ORGANIZATION = text({ notNull: true, default: 'local' })

export const insightSpans = defineTable('insight_spans', {
  organization_id: ORGANIZATION,
  host_id: text({ notNull: true }),
  span_id: text({ notNull: true }),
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
  user_id: text(),
  user_email: text(),
  started_at: bigint({ notNull: true }),
  ended_at: bigint({ notNull: true }),
  duration_ms: bigint({ notNull: true }),
  status: text({ notNull: true }),
  attrs: json({ notNull: true, default: '{}' }),
}, {
  primaryKey: ['organization_id', 'host_id', 'span_id'],
  indexes: [
    { name: 'insight_turns_page', columns: ['organization_id', 'started_at', 'host_id', 'trace_id'], descending: ['started_at', 'host_id', 'trace_id'], where: "kind = 'turn' AND span_id = trace_id" },
    { name: 'insight_turns_user_page', columns: ['organization_id', 'user_id', 'started_at', 'host_id', 'trace_id'], descending: ['started_at', 'host_id', 'trace_id'], where: "kind = 'turn' AND span_id = trace_id" },
    { name: 'insight_turns_host_page', columns: ['organization_id', 'host_id', 'started_at', 'trace_id'], descending: ['started_at', 'trace_id'], where: "kind = 'turn' AND span_id = trace_id" },
    { name: 'insight_turns_session_page', columns: ['organization_id', 'session_id', 'started_at', 'host_id', 'trace_id'], descending: ['started_at', 'host_id', 'trace_id'], where: "kind = 'turn' AND span_id = trace_id" },
    { name: 'insight_turns_provider_page', columns: ['organization_id', 'provider', 'started_at', 'host_id', 'trace_id'], descending: ['started_at', 'host_id', 'trace_id'], where: "kind = 'turn' AND span_id = trace_id" },
    { name: 'insight_spans_trace_idx', columns: ['organization_id', 'host_id', 'trace_id'] },
    { name: 'insight_spans_time_idx', columns: ['started_at'] },
  ],
})

export const insightSpanTexts = defineTable('insight_span_texts', {
  organization_id: ORGANIZATION,
  host_id: text({ notNull: true }),
  span_id: text({ notNull: true }),
  name: text({ notNull: true }),
  text: text({ notNull: true }),
}, {
  primaryKey: ['organization_id', 'host_id', 'span_id', 'name'],
})

export const insightLogEvents = defineTable('insight_log_events', {
  organization_id: ORGANIZATION,
  host_id: text({ notNull: true }),
  event_id: bigint({ notNull: true }),
  trace_id: text({ notNull: true }),
  span_id: text({ notNull: true }),
  occurred_at: bigint({ notNull: true }),
  level: text({ notNull: true }),
  name: text({ notNull: true }),
  tag: text({ notNull: true }),
  file: text({ notNull: true }),
  attrs: json({ notNull: true, default: '{}' }),
}, {
  primaryKey: ['organization_id', 'host_id', 'event_id'],
  indexes: [
    { name: 'insight_log_events_time_idx', columns: ['occurred_at'] },
    { name: 'insight_log_events_trace_idx', columns: ['organization_id', 'host_id', 'trace_id'] },
  ],
})
