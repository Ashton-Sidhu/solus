import type { SessionPullRequestLink } from '@solus/contracts/session-pull-requests'

export type ReplySegment =
  | { kind: 'text'; text: string }
  | { kind: 'pull-requests'; links: SessionPullRequestLink[] }

export interface ReplyPlacement {
  segments: ReplySegment[]
  placed: Set<string>
}

export function pullRequestKey(link: Pick<SessionPullRequestLink, 'repository' | 'number'>): string {
  return `${link.repository}#${link.number}`
}

function escapeRegExp(text: string): string {
  return text.replace(/[.*+?^${}()|[\]\\]/g, '\\$&')
}

function bareUrl(url: string): string {
  return url.replace(/^https?:\/\//i, '').replace(/\/$/, '').toLowerCase()
}

function mentionPattern(link: SessionPullRequestLink): RegExp {
  const [, owner = '', repo = ''] = link.repository.split('/')
  const number = `${link.number}(?!\\d)`
  return new RegExp(
    [
      `${escapeRegExp(bareUrl(link.url))}(?!\\d)`,
      `(?:^|[^\\w/.-])(?:${escapeRegExp(owner)}/)?${escapeRegExp(repo)}#${number}`,
      `\\b(?:PR|pull request) ?#${number}`,
    ].join('|'),
    'i',
  )
}

export function mentionsPullRequest(text: string, link: SessionPullRequestLink): boolean {
  return mentionPattern(link).test(text)
}

const FENCE = /^ {0,3}(`{3,}|~{3,})/
const LIST_ITEM = /^ {0,3}(?:[-*+]|\d{1,9}[.)])[ \t]/
const REFERENCE_DEFINITION = /^ {0,3}\[[^\]]+\]:[ \t]/m

function replyBlocks(text: string): string[] {
  const blocks: string[] = []
  let block = ''
  let fence: string | null = null
  let afterBlank = false
  for (const line of text.match(/[^\n]*\n|[^\n]+$/g) ?? []) {
    const isBlank = line.trim() === ''
    if (fence === null && afterBlank && !isBlank) {
      const continuesList = LIST_ITEM.test(block) && (LIST_ITEM.test(line) || /^[ \t]/.test(line))
      if (!continuesList) {
        blocks.push(block)
        block = ''
      }
    }
    block += line
    const marker = FENCE.exec(line)?.[1]
    if (marker && (fence === null || (marker[0] === fence[0] && marker.length >= fence.length))) {
      fence = fence === null ? marker : null
    }
    afterBlank = fence === null && isBlank
  }
  if (block) blocks.push(block)
  return blocks
}

function isOnlyLink(block: string, link: SessionPullRequestLink): boolean {
  const text = block.trim()
  const href = /^\[[^\]]*\]\(<?([^)\s>]+)>?\)$/.exec(text)?.[1] ?? /^<([^>\s]+)>$/.exec(text)?.[1] ?? text
  return bareUrl(href) === bareUrl(link.url)
}

function joinText(segments: ReplySegment[], text: string): void {
  const last = segments.at(-1)
  if (last?.kind === 'text') last.text += text
  else segments.push({ kind: 'text', text })
}

function joinCard(segments: ReplySegment[], link: SessionPullRequestLink): void {
  const last = segments.at(-1)
  if (last?.kind === 'pull-requests') last.links.push(link)
  else segments.push({ kind: 'pull-requests', links: [link] })
}

export function placeReplyPullRequests(reply: string, links: readonly SessionPullRequestLink[]): ReplyPlacement {
  const mentioned = links.filter((link) => mentionsPullRequest(reply, link))
  if (mentioned.length === 0) return { segments: [{ kind: 'text', text: reply }], placed: new Set() }
  const placed = new Set(mentioned.map(pullRequestKey))
  if (REFERENCE_DEFINITION.test(reply)) {
    return { segments: [{ kind: 'text', text: reply }, { kind: 'pull-requests', links: mentioned }], placed }
  }
  const segments: ReplySegment[] = []
  const waiting = [...mentioned]
  for (const block of replyBlocks(reply)) {
    const isCode = FENCE.test(block)
    const linkOnly = isCode ? undefined : mentioned.find((link) => isOnlyLink(block, link))
    const here = isCode ? [] : linkOnly ? waiting.filter((link) => link === linkOnly) : waiting.filter((link) => mentionsPullRequest(block, link))
    if (!linkOnly) joinText(segments, block)
    for (const link of here) {
      joinCard(segments, link)
      waiting.splice(waiting.indexOf(link), 1)
    }
  }
  for (const link of waiting) joinCard(segments, link)
  return { segments, placed }
}
