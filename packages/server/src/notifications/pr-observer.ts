import type { NotificationPr } from '@solus/contracts/notification-hub'
import type { PullRequest, RepoRef } from '@solus/contracts/providers'
import { z } from 'zod'
import { getDb } from '../db'
import { getDatabase } from '../db/database'
import { recordNotification } from '../data/notifications/store'
import { LOCAL_ORGANIZATION_ID, machineKind } from '../host/machine-kind'
import { hostUserKey } from '../host/host-user'

export interface PrObserverDependencies {
  recipient(): string | null
  organizationId(): string
  now?(): number
}

interface Pending {
  review: number[]
  assigned: number[]
}

const pendingSchema = z.object({ review: z.array(z.number()), assigned: z.array(z.number()) })
const observationSchema = z.object({ pending: z.string(), observed_at: z.number() })

export class PrObserver {
  constructor(private readonly deps: PrObserverDependencies) {}

  async observe(repo: RepoRef, viewer: string, rows: readonly PullRequest[]): Promise<void> {
    const recipient = this.deps.recipient()
    if (!recipient) return
    const login = viewer.toLowerCase()
    const repoKey = `${repo.host}/${repo.owner}/${repo.repo}`.toLowerCase()
    const byNumber = new Map(rows.map((row) => [row.number, row]))
    const current: Pending = {
      review: rows.filter((row) => row.requestedReviewers?.some((reviewer) => reviewer.login.toLowerCase() === login)).map((row) => row.number).sort((a, b) => a - b),
      assigned: rows.filter((row) => row.assignees?.some((assignee) => assignee.toLowerCase() === login)).map((row) => row.number).sort((a, b) => a - b),
    }
    const authority = `${repo.host.toLowerCase()}:${login}`
    const previousRow = observationSchema.nullish().parse(getDb().prepare(
      'SELECT pending, observed_at FROM notification_pr_observations WHERE authority = ? AND repo = ? AND user_id = ?',
    ).get(authority, repoKey, recipient))

    if (previousRow) {
      const previous = pendingSchema.parse(JSON.parse(previousRow.pending))
      const organizationId = this.deps.organizationId()
      const since = previousRow.observed_at
      await getDatabase().transaction(async (tx) => {
        for (const [field, kind] of [['review', 'pr.review_requested'], ['assigned', 'pr.assigned']] as const) {
          const before = new Set(previous[field])
          for (const number of current[field]) {
            if (before.has(number)) continue
            const row = byNumber.get(number)
            const pr: NotificationPr = { ...repo, number }
            if (row?.url) pr.url = row.url
            await recordNotification(tx, {
              organizationId, eventId: `${kind}:${authority}:${repoKey}#${number}:after:${since}`, recipients: [recipient],
              facts: { kind }, resource: { kind: 'pr', pr }, by: { kind: 'upstream', provider: 'github' },
              summary: { title: (row?.title ?? `#${number}`).slice(0, 300), detail: `${repo.owner}/${repo.repo}#${number}` },
            })
          }
        }
      })
    }
    getDb().prepare(`
      INSERT INTO notification_pr_observations (authority, repo, user_id, pending, observed_at) VALUES (?, ?, ?, ?, ?)
      ON CONFLICT (authority, repo, user_id) DO UPDATE SET pending = excluded.pending, observed_at = excluded.observed_at
    `).run(authority, repoKey, recipient, JSON.stringify(current), this.deps.now?.() ?? Date.now())
  }
}

export function hostPrObserver(): PrObserver {
  return new PrObserver({
    recipient: () => machineKind() === 'personal' ? hostUserKey() : null,
    organizationId: () => LOCAL_ORGANIZATION_ID,
  })
}
