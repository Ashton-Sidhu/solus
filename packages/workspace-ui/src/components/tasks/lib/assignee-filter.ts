import { parseIssueKey, type IssueSource } from '@solus/contracts/task-sources'
import type { IssueAssigneeCandidate, IssueSummary } from '@solus/contracts/task-types'
import type { HostApi } from '@solus/client-core/host-api'

function choice(scope: string, person: IssueAssigneeCandidate) {
  return {
    key: JSON.stringify([scope, person.accountId ? 'account' : 'login', person.accountId ?? person.login]),
    label: person.login,
  }
}

export function taskAssigneeChoices(task: Pick<IssueSummary, 'id' | 'providerId' | 'assignees'>) {
  const ref = parseIssueKey(task.id)
  const scope = ref?.provider === 'jira' ? `jira:${ref.cloudId}`
    : ref?.provider === 'linear' ? `linear:${ref.workspaceId}` : task.providerId
  return (task.assignees ?? []).map((person) => choice(scope, person))
}

export function searchAssigneeChoices(
  api: Pick<HostApi, 'issuesListAssigneeCandidates'>,
  sources: Extract<IssueSource, { cloudId: string }>[],
  query: string,
  apply: (choices: ReturnType<typeof choice>[], failed: boolean) => void,
) {
  let current = true
  const timer = setTimeout(async () => {
    const results = await Promise.allSettled(sources.map(async (source) => {
      const people = await api.issuesListAssigneeCandidates({ source, query })
      return people.map((person) => choice(`jira:${source.cloudId}`, person))
    }))
    if (current) apply(
      results.flatMap((result) => result.status === 'fulfilled' ? result.value : []),
      results.some((result) => result.status === 'rejected'),
    )
  }, 250)
  return () => {
    current = false
    clearTimeout(timer)
  }
}

export function visibleAssigneeChoices(known: { key: string; label: string }[], query: string, found: typeof known) {
  const needle = query.trim().toLowerCase()
  const choices = [...known.filter((person) => person.label.toLowerCase().includes(needle)), ...found]
  return [...new Map(choices.map((person) => [person.key, person])).values()]
    .sort((a, b) => a.label.localeCompare(b.label))
}
