

import { repositoryKeyOf } from '@solus/contracts/repository-key'
import type { IssueProviderId } from '@solus/contracts/task-types'

const GITHUB_ISSUE_REFERENCE = /^([^/\s#]+)\/([^/\s#]+)#\d+$/

export function taskRepositoryKey(task: { providerId: IssueProviderId; reference?: string }): string | null {
  if (task.providerId !== 'github' || !task.reference) return null
  const match = GITHUB_ISSUE_REFERENCE.exec(task.reference)
  return match ? repositoryKeyOf({ host: 'github.com', owner: match[1], repo: match[2] }) : null
}

export function guessTaskProject(
  task: { providerId: IssueProviderId; reference?: string },
  hasConnectedCheckout: (projectKey: string) => boolean,
  inputBarProjectKey: string | null,
): string | null {
  const repositoryKey = taskRepositoryKey(task)
  if (repositoryKey && hasConnectedCheckout(repositoryKey)) return repositoryKey
  return inputBarProjectKey
}
