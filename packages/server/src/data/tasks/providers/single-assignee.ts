import type { IssueUpdatePatch } from '@solus/contracts/task-types'

export function requestedSingleAssignee(patch: IssueUpdatePatch, providerName: string): string | null | undefined {
  if (patch.assignees && patch.assignees.length > 1) throw new Error(`${providerName} supports one assignee per issue.`)
  const assignee = patch.assignees ? patch.assignees[0] ?? null : patch.assignee
  return assignee === '' ? null : assignee
}
