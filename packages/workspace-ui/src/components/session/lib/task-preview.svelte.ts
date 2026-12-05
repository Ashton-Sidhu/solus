import { GitPullRequestIcon } from '../../ui/octicons'
import type { IssueDetails, IssueLink, IssueSidebarPrLink } from '@solus/contracts/task-types'
import type { LinkedPrLifecycle } from '../../tasks/task-page/lib/task-prs'
import type { LinkedPr, PrLink } from '../../../contexts/prs/linked-pr'
import { taskPrRows, prLifecycleOf, titleWithoutPrRef } from '../../tasks/task-page/lib/task-prs'
import { prStatusBadge } from '../../prs/lib/pr-utils'

const SETTLE_MS = 220

export class TaskPreviewDetails {
  private timer: ReturnType<typeof setTimeout> | null = null
  private readonly requested = new Set<string>()

  constructor(
    private readonly load: (taskId: string) => Promise<IssueDetails | null>,
  ) {}

  request(taskId: string | null | undefined): void {
    this.cancel()
    if (!taskId || this.requested.has(taskId)) return
    this.timer = setTimeout(() => {
      this.timer = null
      if (this.requested.has(taskId)) return
      this.requested.add(taskId)
      void this.load(taskId).catch(() => this.requested.delete(taskId))
    }, SETTLE_MS)
  }

  cancel(): void {
    if (this.timer === null) return
    clearTimeout(this.timer)
    this.timer = null
  }
}

export interface TaskPreviewPrRow {
  key: string
  link: IssueLink | null
  ref: string
  title: string
  url: string | null
  state: LinkedPrLifecycle | null
  missing: boolean
}

export function previewPrGlyph(state: LinkedPrLifecycle | null) {
  const badge = prStatusBadge(state)
  if (badge) return { Icon: badge.Icon, tone: badge.tone }
  return { Icon: GitPullRequestIcon, tone: 'var(--solus-text-tertiary)' }
}

export function previewPrRows(
  links: IssueLink[],
  snapshotLink: IssueSidebarPrLink | null,
  readPr: (link: PrLink) => LinkedPr | null,
): TaskPreviewPrRow[] {
  const rows = taskPrRows(links, readPr)
  if (rows.length) {
    return rows.map((row) => ({
      key: row.key,
      link: row.link,
      ref: row.ref,
      title: row.title,
      url: row.url,
      state: row.state,
      missing: row.missing,
    }))
  }
  if (!snapshotLink) return []
  const pr = readPr(snapshotLink)
  const ref = `#${pr?.number ?? snapshotLink.number}`
  return [{
    key: pr?.key ?? `pr:${snapshotLink.number}`,
    link: null,
    ref,
    title: titleWithoutPrRef(pr?.title ?? '', ref),
    url: pr?.url ?? snapshotLink.url ?? null,
    state: prLifecycleOf(pr?.pullRequest),
    missing: pr?.missing ?? snapshotLink.missing === true,
  }]
}
