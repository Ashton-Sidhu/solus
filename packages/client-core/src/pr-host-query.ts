import { parseGitHubPullRequestUrl, type GitHubPullRequestUrl } from '@solus/contracts/providers'

export function prSearchUrl(query: string): GitHubPullRequestUrl | null {
  const value = query.trim()
  return /^https:\/\/github\.com\/\S+$/i.test(value) ? parseGitHubPullRequestUrl(value) : null
}

export type PrSearchReview = 'approved' | 'changes-requested' | 'review-required' | 'none'
export type PrSearchChecks = 'passing' | 'failing'

export interface PrSearchQualifiers {
  labels?: string[][]
  excludedLabels?: string[]
  author?: string
  draft?: 'only' | 'hide'
  review?: PrSearchReview
  checks?: PrSearchChecks
}

export interface PrSearchQuery {
  text: string
  qualifiers: PrSearchQualifiers
}

export interface PrMenuQualifiers {
  labels?: string[][]
  excludedLabels?: string[]
  author?: string | null
  draft?: 'only' | 'hide' | null
}

const GITHUB_REVIEW = {
  approved: 'approved',
  'changes-requested': 'changes_requested',
  'review-required': 'required',
  none: 'none',
} satisfies { [review in PrSearchReview]: string }

function quoted(name: string): string {
  return `"${name.replaceAll('"', '')}"`
}

export function withMenuQualifiers(query: PrSearchQuery, menu: PrMenuQualifiers): PrSearchQuery {
  const typed = query.qualifiers
  const qualifiers: PrSearchQualifiers = { ...typed }
  const labels = [...(typed.labels ?? []), ...(menu.labels ?? [])]
  const excludedLabels = [...(typed.excludedLabels ?? []), ...(menu.excludedLabels ?? [])]
  if (labels.length > 0) qualifiers.labels = labels
  if (excludedLabels.length > 0) qualifiers.excludedLabels = excludedLabels
  if (!typed.author && menu.author) qualifiers.author = menu.author
  if (!typed.draft && menu.draft) qualifiers.draft = menu.draft
  return { text: query.text, qualifiers }
}

export function hostSearchQuery(query: PrSearchQuery): string {
  const { qualifiers } = query
  const parts: string[] = []
  for (const group of qualifiers.labels ?? []) parts.push(`label:${group.map(quoted).join(',')}`)
  for (const name of qualifiers.excludedLabels ?? []) parts.push(`-label:${quoted(name)}`)
  if (qualifiers.author) {
    parts.push(`author:${qualifiers.author.toLowerCase() === 'me' ? '@me' : qualifiers.author}`)
  }
  if (qualifiers.draft) parts.push(`draft:${qualifiers.draft === 'only'}`)
  if (qualifiers.review) parts.push(`review:${GITHUB_REVIEW[qualifiers.review]}`)
  if (qualifiers.checks) parts.push(`status:${qualifiers.checks === 'passing' ? 'success' : 'failure'}`)
  const text = query.text.trim()
  if (text) parts.push(text)
  return parts.join(' ')
}
