import type { IssueLink } from '@solus/contracts/task-types'
import type { LinkedPr } from '../../../../contexts/prs/linked-pr'

export interface LinkedPrLifecycle {
  state: 'open' | 'closed' | 'merged'
  draft: boolean
}

export function prLifecycleOf(
  pr: { state: LinkedPrLifecycle['state']; draft: boolean } | null | undefined,
): LinkedPrLifecycle | null {
  return pr ? { state: pr.state, draft: pr.draft } : null
}

export interface TaskPrRow {
  key: string
  link: IssueLink
  number: number
  ref: string
  title: string
  url: string | null
  state: LinkedPrLifecycle | null
  missing: boolean
}

export function titleWithoutPrRef(title: string, ref: string): string {
  if (!title.startsWith(ref)) return title
  const remainder = title.slice(ref.length)
  if (!remainder || /^[-\s:–—]/.test(remainder)) {
    return remainder.replace(/^[-\s:–—]+/, '')
  }
  return title
}

export function linkedPrTitle(link: IssueLink, ref: string, liveTitle?: string): string {
  return titleWithoutPrRef(liveTitle || link.liveTitle || link.title, ref)
}

export function taskPrRows(
  links: IssueLink[],
  readPr: (link: IssueLink) => LinkedPr | null,
): TaskPrRow[] {
  return links
    .filter((link) => link.kind === 'pr')
    .map((link) => {
      const pr = readPr(link)
      const number = pr?.number ?? Number(link.targetKey)
      const valid = Number.isSafeInteger(number) && number > 0
      const ref = valid ? `#${number}` : link.targetKey
      return {
        key: pr?.key ?? `pr:${link.targetScope}:${link.targetKey}`,
        link,
        number: valid ? number : 0,
        ref,
        title: linkedPrTitle(link, ref, pr?.title),
        url: pr?.url ?? link.url ?? null,
        state: prLifecycleOf(pr?.pullRequest),
        missing: pr?.missing ?? link.missing === true,
      }
    })
    .sort((left, right) => right.link.linkedAt - left.link.linkedAt)
}
