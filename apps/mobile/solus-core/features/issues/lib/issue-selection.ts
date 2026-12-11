import type { IssueAssigneeCandidate } from '@solus/contracts/task-types'
import { selectionChanges, type SelectionDraft } from '../../../lib/source-control/selection'

export function issueLabelsAfterPicks(labels: readonly string[], draft: SelectionDraft<string>): readonly string[] | null {
  const { add, remove } = selectionChanges(draft, (name) => labels.includes(name))
  if (add.length + remove.length === 0) return null
  return [...labels.filter((name) => !remove.includes(name)), ...add]
}

export function assigneeKey(person: IssueAssigneeCandidate): string {
  return person.accountId ?? person.login
}

export function isSameAssignee(left: IssueAssigneeCandidate, right: IssueAssigneeCandidate): boolean {
  if (left.accountId !== undefined && right.accountId !== undefined) return left.accountId === right.accountId
  return left.login.toLowerCase() === right.login.toLowerCase()
}

export function issueAssigneeHeld(assignees: readonly IssueAssigneeCandidate[], candidate: IssueAssigneeCandidate): boolean {
  return assignees.some((person) => isSameAssignee(person, candidate))
}

export function issueAssigneesAfterPicks(
  assignees: readonly IssueAssigneeCandidate[],
  draft: SelectionDraft<IssueAssigneeCandidate>,
): readonly string[] | null {
  const { add, remove } = selectionChanges(draft, (_, candidate) => issueAssigneeHeld(assignees, candidate))
  if (add.length + remove.length === 0) return null
  return [
    ...assignees.filter((person) => !issueAssigneeHeld(remove, person)).map((person) => person.login),
    ...add.map((candidate) => candidate.login),
  ]
}

export interface IssuePicks<T> {
  readonly basis: object | null
  readonly draft: SelectionDraft<T>
  readonly written: readonly string[] | null
}

export function noIssuePicks<T>(): IssuePicks<T> {
  return { basis: null, draft: new Map(), written: null }
}

export function issuePicksFor<T>(picks: IssuePicks<T>, basis: object, isOpen: boolean): IssuePicks<T> {
  if (picks.basis === basis) return picks
  return { basis, draft: isOpen ? picks.draft : new Map(), written: null }
}

export function issuePicksAfterFailedWrite<T>(latest: IssuePicks<T>, sent: IssuePicks<T>): IssuePicks<T> {
  if (latest.written !== sent.written) return latest
  return latest.draft === sent.draft ? noIssuePicks() : { ...latest, written: null }
}

export function issueWriteAfterPicks(
  after: readonly string[] | null,
  held: readonly string[],
  written: readonly string[] | null,
): readonly string[] | null {
  const target = after ?? held
  const sent = written ?? held
  const isSame = target.length === sent.length && target.every((value) => sent.includes(value))
  return isSame ? null : target
}
