import type { IssueProviderId } from '@solus/contracts/task-types'
import { getDatabase } from '../../db/database'
import { LOCAL_ORGANIZATION_ID } from '../../host/machine-kind'
import { githubCredentials } from '../../providers/github/credentials'
import { recordNotification } from '../notifications/store'

export interface TaskAssignment {
  taskId: string
  title: string
  provider: IssueProviderId
  assignee: string
  updatedAt: number
}

async function githubViewerLogin(): Promise<string | null> {
  return (await githubCredentials().status()).login ?? null
}

export async function notifyTaskAssignments(
  assigned: readonly TaskAssignment[],
  personKey: string,
  viewerLogin: () => Promise<string | null> = githubViewerLogin,
): Promise<void> {
  const onGithub = assigned.filter((assignment) => assignment.provider === 'github')
  if (!onGithub.length) return
  const login = (await viewerLogin())?.toLowerCase()
  if (!login) return
  const mine = onGithub.filter((assignment) => assignment.assignee.toLowerCase() === login)
  if (!mine.length) return
  await getDatabase().transaction(async (tx) => {
    for (const assignment of mine) {
      await recordNotification(tx, {
        organizationId: LOCAL_ORGANIZATION_ID,
        eventId: `issue.assigned:${assignment.taskId}:${login}:${assignment.updatedAt}`,
        recipients: [personKey],
        resource: { kind: 'issue', issueId: assignment.taskId },
        by: { kind: 'upstream', provider: 'github' },
        facts: { kind: 'issue.assigned' },
        summary: { title: assignment.title.slice(0, 300) },
      })
    }
  })
}
