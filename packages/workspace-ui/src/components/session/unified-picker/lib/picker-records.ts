import type { Automation } from '@solus/contracts/types'
import type { PullRequest } from '@solus/contracts/providers'
import type { SearchQuery } from '@solus/contracts/search-query'
import type { ListProjectOption } from '../../../ui/list-page/list-page'
import type { WorkspaceItem } from '../../../workspace/lib/workspace-items'
import { activityScore, compareRelevance, nameScore, type Relevance } from './picker-relevance'
import type { PickerRecordResultType } from './picker-result-types'
import { matchWindow, type PickerSort } from './picker-search'


export interface FoundPullRequest {
  pullRequest: PullRequest
  serverId: string
  projectRoot: string
  projectLabel: string
}

export interface PickerAction {
  id: string
  label: string
  hint?: string
  run: () => void
}

export type PickerRecord =
  | { type: 'work'; item: WorkspaceItem }
  | { type: 'automation'; automation: Automation }
  | { type: 'pullRequest'; found: FoundPullRequest; hostMatched: boolean }
  | { type: 'project'; project: ListProjectOption }
  | { type: 'action'; action: PickerAction }

export interface RankedRecord {
  record: PickerRecord
  relevance: Relevance
  passage?: string
}

export const RECORD_SECTION_ORDER: readonly PickerRecordResultType[] = ['works', 'pullRequests', 'automations', 'projects']

export function recordResultType(record: PickerRecord): PickerRecordResultType | null {
  switch (record.type) {
    case 'work': return 'works'
    case 'automation': return 'automations'
    case 'pullRequest': return 'pullRequests'
    case 'project': return 'projects'
    case 'action': return null
  }
}

export function recordKey(record: PickerRecord): string {
  switch (record.type) {
    case 'work': return `work:${record.item.id}`
    case 'automation': return `automation:${record.automation.id}`
    case 'pullRequest': return `pr:${record.found.serverId}:${record.found.projectRoot}:${record.found.pullRequest.number}`
    case 'project': return `project:${record.project.key}`
    case 'action': return `action:${record.action.id}`
  }
}

export function recordTitle(record: PickerRecord): string {
  switch (record.type) {
    case 'work': return record.item.title
    case 'automation': return record.automation.name || 'Untitled automation'
    case 'pullRequest': return record.found.pullRequest.title
    case 'project': return record.project.label
    case 'action': return record.action.label
  }
}

export function recordTimestamp(record: PickerRecord): number {
  switch (record.type) {
    case 'work': return record.item.timestamp
    case 'automation': return Date.parse(record.automation.updatedAt) || 0
    case 'pullRequest': return Date.parse(record.found.pullRequest.updatedAt) || 0
    case 'project':
    case 'action': return 0
  }
}

function recordEvidence(record: PickerRecord): string {
  switch (record.type) {
    case 'work': return record.item.snippet
    case 'automation': return record.automation.action.prompt
    case 'pullRequest': return `${record.found.pullRequest.headRef} ${record.found.pullRequest.author}`
    case 'project': return record.project.projectKey
    case 'action': return ''
  }
}

export function matchRecord(record: PickerRecord, search: SearchQuery, now: number): RankedRecord | null {
  const activity = activityScore(recordTimestamp(record), now)
  if (search.isEmpty) return { record, relevance: { tier: 'evidence', score: activity } }
  if (record.type === 'pullRequest' && search.words.length === 1 && search.words[0] === String(record.found.pullRequest.number)) {
    return { record, relevance: { tier: 'id', score: activity } }
  }
  const title = recordTitle(record)
  if (search.matchName(title)) return { record, relevance: { tier: 'name', score: nameScore(title, search) + activity } }
  const evidence = recordEvidence(record)
  if (evidence && search.holdsEveryWord(evidence)) {
    return { record, relevance: { tier: 'evidence', score: activity }, passage: matchWindow(evidence, search) }
  }
  if (record.type === 'pullRequest' && record.hostMatched) return { record, relevance: { tier: 'evidence', score: activity } }
  return null
}

function compareRanked(sort: PickerSort) {
  return (a: RankedRecord, b: RankedRecord): number =>
    (sort === 'relevance' ? compareRelevance(a.relevance, b.relevance) : 0)
    || recordTimestamp(b.record) - recordTimestamp(a.record)
}

export function rankRecords(
  records: readonly PickerRecord[],
  search: SearchQuery,
  sort: PickerSort,
  now: number,
  since: number | undefined,
): Map<PickerRecordResultType, RankedRecord[]> {
  const byType = new Map<PickerRecordResultType, RankedRecord[]>()
  for (const record of records) {
    const type = recordResultType(record)
    if (!type) continue
    const ts = recordTimestamp(record)
    if (since !== undefined && ts && ts < since) continue
    const ranked = matchRecord(record, search, now)
    if (!ranked) continue
    const list = byType.get(type)
    if (list) list.push(ranked)
    else byType.set(type, [ranked])
  }
  for (const list of byType.values()) list.sort(compareRanked(search.isEmpty ? 'recency' : sort))
  return byType
}

export function matchActions(actions: readonly PickerAction[], search: SearchQuery): PickerAction[] {
  return search.isEmpty ? [...actions] : actions.filter((action) => !!search.matchName(action.label))
}
