import type {
  MetricsFieldDescriptor,
  MetricsFieldGroup,
  MetricsSchema,
} from '@solus/contracts/observability-types'






export interface SchemaSource {
  name: string
  description: string
  columns: MetricsFieldDescriptor[]
  role: 'table' | 'internal' | 'fact'
}

export function schemaSources(schema: MetricsSchema): SchemaSource[] {
  const views = schema.views
    .map((view): SchemaSource => ({
      name: view.view,
      description: view.description,
      columns: view.columns,
      role: view.internal ? 'internal' : 'table',
    }))
  return [
    ...views,
    {
      name: schema.base.table,
      description: schema.base.description,
      columns: schema.base.columns,
      role: 'fact',
    },
  ]
}

export const JOIN_KEY = 'trace_id'

export const FACT_TABLE_NOTE = 'renders as a plain grid, no drill-through'

const GROUP_LABELS = {
  dimension: { label: 'Dimensions', hint: 'group and filter by these' },
  measure: { label: 'Measures', hint: 'aggregate these' },
  child_time: { label: 'Child time', hint: 'summed per turn — no join needed' },
  tool: { label: 'Tool facts', hint: 'null for non-tool kinds' },
  timing: { label: 'Timing & status', hint: '' },
  identity: { label: 'Links & ids', hint: '' },
  detail: { label: 'Details', hint: '' },
} satisfies Record<MetricsFieldGroup, { label: string; hint: string }>

const GROUP_ORDER: MetricsFieldGroup[] = [
  'dimension', 'measure', 'child_time', 'tool', 'timing', 'identity', 'detail',
]

export interface SchemaColumnGroup {
  label: string
  hint: string
  columns: MetricsFieldDescriptor[]
}

export interface SchemaColumnMatch {
  source: string
  column: MetricsFieldDescriptor
}

function matchRank(column: MetricsFieldDescriptor, needle: string): number {
  const name = column.name.toLowerCase()
  if (name === needle) return 0
  if (name.startsWith(needle)) return 1
  if (name.includes(needle)) return 2
  if (column.description.toLowerCase().includes(needle)) return 3
  return -1
}

export function searchColumns(
  sources: SchemaSource[],
  query: string,
): SchemaColumnMatch[] {
  const needle = query.trim().toLowerCase()
  if (!needle) return []
  const ranked: Array<{ rank: number; order: number; match: SchemaColumnMatch }> = []
  let order = 0
  for (const source of sources) {
    for (const column of source.columns) {
      const rank = matchRank(column, needle)
      if (rank >= 0) ranked.push({ rank, order, match: { source: source.name, column } })
      order += 1
    }
  }
  ranked.sort((left, right) => left.rank - right.rank || left.order - right.order)
  return ranked.map((entry) => entry.match)
}

export function queryTables(schema: MetricsSchema): SchemaSource[] {
  return schemaSources(schema).filter((source) => source.role === 'table')
}

export function advancedSources(schema: MetricsSchema): SchemaSource[] {
  return schemaSources(schema).filter((source) => source.role !== 'table')
}

export interface EnumeratedValue {
  value: string
  gloss: string
}

export interface EnumeratedDescription {
  lead: string
  values: EnumeratedValue[]
}

const QUOTED_VALUE = /'([^']+)'(?:\s*\(([^)]*)\))?/g

export function enumeratedValues(description: string): EnumeratedDescription | null {
  const colon = description.indexOf(':')
  if (colon < 0) return null
  const rest = description.slice(colon + 1)
  if (!rest.trimStart().startsWith("'")) return null
  const values = [...rest.matchAll(QUOTED_VALUE)]
    .map((match) => ({ value: match[1], gloss: match[2]?.trim() ?? '' }))
  if (values.length < 2) return null
  return { lead: description.slice(0, colon).trim(), values }
}

export function groupedColumns(columns: MetricsFieldDescriptor[]): SchemaColumnGroup[] {
  const buckets = new Map<MetricsFieldGroup, MetricsFieldDescriptor[]>()
  for (const column of columns) {
    const group: MetricsFieldGroup = column.group && GROUP_ORDER.includes(column.group)
      ? column.group
      : 'detail'
    const bucket = buckets.get(group)
    if (bucket) bucket.push(column)
    else buckets.set(group, [column])
  }
  if (buckets.size <= 1) return columns.length ? [{ label: '', hint: '', columns }] : []
  return GROUP_ORDER
    .filter((group) => buckets.has(group))
    .map((group) => ({ ...GROUP_LABELS[group], columns: buckets.get(group) ?? [] }))
}
