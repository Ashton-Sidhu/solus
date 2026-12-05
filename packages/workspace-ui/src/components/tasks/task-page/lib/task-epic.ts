import type { Issue, IssueProviderId } from '@solus/contracts/task-types'
import { PROVIDER_NAMES } from '../../lib/tasks-api'

export interface TaskEpicRow {
  providerId: IssueProviderId
  title: string
  ref: string
  url: string
  hint: string
}

export function taskEpicRow(task: Pick<Issue, 'epic'>): TaskEpicRow | null {
  const epic = task.epic
  if (!epic) return null
  const ref = epicRef(epic.provider, epic.externalId)
  return {
    providerId: epic.provider,
    title: epic.title,
    ref,
    url: epic.url,
    hint: `Open ${PROVIDER_NAMES[epic.provider]} ${ref} — ${epic.title}`,
  }
}

function epicRef(provider: IssueProviderId, externalId: string): string {
  if (provider !== 'github') return externalId
  return /^\d+$/.test(externalId) ? `#${externalId}` : externalId
}
