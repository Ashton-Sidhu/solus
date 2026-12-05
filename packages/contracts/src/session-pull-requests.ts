

import { z } from 'zod'
import { solusAgentToolName } from './agent-tools'
import { parseGitHubPullRequestUrl } from './providers'
import type { IssuePrSnapshot } from './task-types'
import type { Attribution } from './user'

export function pullRequestIdentityOf(url: string): { repository: string; number: number; url: string } | null {
  const parsed = parseGitHubPullRequestUrl(url)
  if (!parsed) return null
  const { host, owner, repo } = parsed.baseRepo
  return { repository: `${host}/${owner}/${repo}`.toLowerCase(), number: parsed.number, url: parsed.url }
}

const pullRequestBatchInputSchema = z.object({
  kind: z.literal('pr'),
  target_ids: z.array(z.string()).optional(),
  states: z.array(z.string()).optional(),
})

export function pullRequestBatchOf(
  toolName: string,
  input: string | null | undefined,
): { action: 'link'; count: number } | { action: 'unlink'; states: string[] } | null {
  const name = solusAgentToolName(toolName)
  if ((name !== 'link' && name !== 'unlink') || !input) return null
  let parsed: z.infer<typeof pullRequestBatchInputSchema>
  try {
    const result = pullRequestBatchInputSchema.safeParse(JSON.parse(input))
    if (!result.success) return null
    parsed = result.data
  } catch {
    return null
  }
  if (name === 'link' && parsed.target_ids?.length) return { action: 'link', count: parsed.target_ids.length }
  if (name === 'unlink' && parsed.states?.length) return { action: 'unlink', states: parsed.states }
  return null
}

export type SessionPullRequestSource = 'branch' | 'created' | 'agent' | 'manual'

export interface SessionPullRequestLink {
  sessionId: string
  repository: string
  number: number
  url: string
  title: string
  source: SessionPullRequestSource
  createdBy?: Attribution
  linkedAt: number
  snapshot?: IssuePrSnapshot
  missing?: boolean
  watch?: { startedAt: number }
}

export type SessionPullRequestWatchOutcome =
  | 'started'
  | 'already-watching'
  | 'stopped'
  | 'not-linked'
  | 'session-settled'
  | 'merged'
  | 'closed'
  | 'missing'

export interface SessionPullRequestIdentity {
  repository: string
  number: number
}

export interface SessionPullRequestState {
  items: SessionPullRequestLink[]
  dismissed?: SessionPullRequestIdentity[]
}

export function isSessionPullRequestDismissed(
  dismissed: readonly SessionPullRequestIdentity[] | undefined,
  url: string | null | undefined,
): boolean {
  if (!dismissed?.length || !url) return false
  const identity = pullRequestIdentityOf(url)
  return identity !== null && dismissed.some(
    (entry) => entry.repository === identity.repository && entry.number === identity.number,
  )
}

export interface SessionPullRequestsBySession {
  [sessionId: string]: SessionPullRequestLink[]
}
