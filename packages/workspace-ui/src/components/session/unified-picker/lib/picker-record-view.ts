import type { Automation } from '@solus/contracts/types'
import type { PullRequest } from '@solus/contracts/providers'
import type { WorkListing } from '../../../../contexts/works/works.store.svelte'
import { folderLabel, triggerSummary } from '../../../automations/lib/automation-format'
import { buildWorkspaceItems, type WorkReviewLookup, type WorkspaceItem, type WorkspaceProjects } from '../../../workspace/lib/workspace-items'
import type { PickerRecord } from './picker-records'
import type { PickerEntry } from './picker-rows'


const WORK_KIND_LABELS = { doc: 'Doc', slides: 'Slides', artifact: 'Artifact', app: 'App' } satisfies Record<WorkspaceItem['glyph'], string>

export function workKindLabel(item: WorkspaceItem): string {
  return WORK_KIND_LABELS[item.glyph]
}

export function recordDetail(record: PickerRecord): string {
  switch (record.type) {
    case 'work': return `${workKindLabel(record.item)} · ${record.item.projectLabel}`
    case 'automation': {
      const { automation } = record
      const schedule = automation.enabled ? triggerSummary(automation.trigger) : 'Paused'
      return `${schedule} · ${folderLabel(automation.action.cwd)}`
    }
    case 'pullRequest': {
      const { pullRequest, projectLabel } = record.found
      const state = pullRequestStateLabel(pullRequest)
      return `#${pullRequest.number}${state === 'Open' ? '' : ` · ${state}`} · ${projectLabel} · ${pullRequest.author}`
    }
    case 'project': return record.project.projectKey
    case 'action': return ''
  }
}

const PREVIEW_BODY_MAX = 6000

export function previewBody(text: string): string {
  if (text.length <= PREVIEW_BODY_MAX) return text
  const cut = text.slice(0, PREVIEW_BODY_MAX)
  const lineEnd = cut.lastIndexOf('\n')
  return `${lineEnd > PREVIEW_BODY_MAX / 2 ? cut.slice(0, lineEnd) : cut}\n\n…`
}

export function workPreviewBody(title: string, content: string): string {
  const heading = /^\s*#\s+(.+?)\s*(?:\n|$)/.exec(content)
  const repeatsTitle = heading?.[1]?.trim().toLowerCase() === title.trim().toLowerCase()
  return previewBody(repeatsTitle && heading ? content.slice(heading[0].length) : content)
}

export function pullRequestStateLabel(pullRequest: Pick<PullRequest, 'state' | 'draft'>): string {
  if (pullRequest.state === 'merged') return 'Merged'
  if (pullRequest.state === 'closed') return 'Closed'
  return pullRequest.draft ? 'Draft' : 'Open'
}

export function recordOpenLabel(record: PickerRecord): string {
  if (record.type === 'project') return 'New session'
  return record.type === 'action' ? 'Run' : 'Open'
}

export function entryOpenLabel(entry: PickerEntry): string {
  if (entry.kind === 'record') return recordOpenLabel(entry.record)
  return entry.kind === 'task' ? 'Open issue' : 'Resume'
}

export function hasActionBar(entry: PickerEntry | null): boolean {
  if (!entry || entry.kind === 'record') return false
  return entry.kind !== 'conversation'
}

export function workRecords(
  works: WorkListing[],
  projects: WorkspaceProjects,
  reviews: WorkReviewLookup,
  scopeProjectKey: string | null,
): PickerRecord[] {
  return buildWorkspaceItems(works, projects, reviews)
    .filter((item) => !scopeProjectKey || item.projectKey === scopeProjectKey)
    .map((item) => ({ type: 'work', item }))
}

export function automationRecords(
  automations: readonly Automation[],
  projectKeyOf: (automation: Automation) => string,
  scopeProjectKey: string | null,
): PickerRecord[] {
  return automations
    .filter((automation) => !scopeProjectKey || projectKeyOf(automation) === scopeProjectKey)
    .map((automation) => ({ type: 'automation', automation }))
}
