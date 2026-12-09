import { clip } from '@solus/contracts/session-exchange'
import type { IssueEpic, IssueLink } from '@solus/contracts/task-types'

const EPIC_BODY_LIMIT = 2000

export function formatTaskContext(task: { id: string; title?: string }): string {
  const title = task.title ? ` — "${task.title}"` : ''
  return [
    `[Working On Issue${title} (issue_id: ${task.id})]`,
    `Call read_issue with issue_id "${task.id}" before you start work. It returns the description, state, columns, comments, epic, and linked items. Call it again only to refresh them. It lists session IDs; use solus_session_read for the status and history of a prior attempt.`,
  ].join('\n')
}

export function formatTaskEpic(epic: IssueEpic): string[] {
  const ref = /^\d+$/.test(epic.externalId) ? `#${epic.externalId}` : epic.externalId
  const lines = [`Epic: ${epic.provider} ${ref} — "${epic.title}" — ${epic.url}`]
  const body = clip(epic.body, EPIC_BODY_LIMIT)
  if (body) lines.push(`  ${body}`)
  return lines
}

export function formatTaskLink(link: IssueLink): string {
  const title = link.liveTitle ?? link.title
  const status = link.liveStatus ? ` [${link.liveStatus}]` : ''
  switch (link.kind) {
    case 'work':
      return `work ${link.targetKey} — "${title}"${status} (read_work)`
    case 'plan':
      return `plan ${link.targetScope}__${link.targetKey} — "${title}"${status} (read_plan with session_id "${link.targetScope}")`
    case 'pr':
      return `PR #${link.targetKey} — "${title}"${link.url ? ` — ${link.url}` : ''} (gh pr view ${link.targetKey})`
    case 'automation':
      return `automation ${link.targetKey} — "${title}"${status} (read_automations)`
  }
}
