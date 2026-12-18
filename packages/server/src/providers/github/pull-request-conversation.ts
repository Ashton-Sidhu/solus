import type { PrCommentActivityItem, PrConversationItem, PrReviewer, RepoRef } from '@solus/contracts/providers'
import type { GitHubClient } from './octokit'
import { GITHUB_REACTION_FIELDS, toPrReactions, type GqlReactionFields } from './pr-social'

const PR_CONVERSATION_QUERY = `
  query PrConversation(
    $owner: String!
    $repo: String!
    $number: Int!
    $commentsCursor: String
    $reviewsCursor: String
    $timelineCursor: String
    $includeComments: Boolean!
    $includeReviews: Boolean!
    $includeTimeline: Boolean!
  ) {
    viewer { login }
    repository(owner: $owner, name: $repo) {
      pullRequest(number: $number) {
        comments(first: 100, after: $commentsCursor) @include(if: $includeComments) {
          pageInfo { hasNextPage endCursor }
          nodes { id author { login avatarUrl } body createdAt lastEditedAt isMinimized url ${GITHUB_REACTION_FIELDS} }
        }
        reviews(first: 100, after: $reviewsCursor) @include(if: $includeReviews) {
          pageInfo { hasNextPage endCursor }
          nodes { id author { login avatarUrl } body createdAt lastEditedAt isMinimized submittedAt state url ${GITHUB_REACTION_FIELDS} }
        }
        timelineItems(
          first: 100
          after: $timelineCursor
          itemTypes: [LABELED_EVENT, UNLABELED_EVENT, REVIEW_DISMISSED_EVENT]
        ) @include(if: $includeTimeline) {
          pageInfo { hasNextPage endCursor }
          nodes {
            __typename
            ... on ReviewDismissedEvent {
              review { id }
              previousReviewState
            }
            ... on LabeledEvent {
              id
              actor { login avatarUrl }
              createdAt
              label { name color }
            }
            ... on UnlabeledEvent {
              id
              actor { login avatarUrl }
              createdAt
              label { name color }
            }
          }
        }
      }
    }
  }
`

interface GqlConversationNode extends GqlReactionFields {
  id: string
  author: { login: string; avatarUrl: string } | null
  body: string
  createdAt: string
  lastEditedAt?: string | null
  isMinimized: boolean
  url?: string
}

interface GqlReviewBody extends GqlConversationNode {
  submittedAt: string | null
  state: Exclude<PrReviewer['state'], null>
}

interface GqlLabelEvent {
  __typename: 'LabeledEvent' | 'UnlabeledEvent'
  id: string
  actor: { login: string; avatarUrl: string } | null
  createdAt: string
  label: { name: string; color: string }
}

interface GqlReviewDismissedEvent {
  __typename: 'ReviewDismissedEvent'
  review: { id: string } | null
  previousReviewState: GqlReviewBody['state']
}

interface GqlConversationPage<T> {
  pageInfo: { hasNextPage: boolean; endCursor: string | null }
  nodes: T[]
}

interface PrConversationResponse {
  viewer: { login: string }
  repository: {
    pullRequest: {
      comments?: GqlConversationPage<GqlConversationNode>
      reviews?: GqlConversationPage<GqlReviewBody>
      timelineItems?: GqlConversationPage<GqlLabelEvent | GqlReviewDismissedEvent>
    }
  }
}

function commentItem(node: GqlConversationNode | GqlReviewBody, viewer: string): PrCommentActivityItem {
  const item: PrCommentActivityItem = {
    id: node.id,
    kind: 'state' in node ? 'review' : 'comment',
    author: node.author?.login ?? '',
    body: node.body,
    createdAt: node.createdAt,
    reactions: toPrReactions(node, viewer),
  }
  if ('state' in node) {
    item.reviewState = node.state
    item.createdAt = node.submittedAt ?? node.createdAt
  }
  if (node.author?.avatarUrl) item.authorAvatarUrl = node.author.avatarUrl
  if (node.lastEditedAt) item.editedAt = node.lastEditedAt
  if (node.url) item.url = node.url
  return item
}

function labelItem(event: GqlLabelEvent): PrConversationItem {
  const item: PrConversationItem = {
    id: event.id,
    kind: 'label',
    author: event.actor?.login ?? '',
    createdAt: event.createdAt,
    action: event.__typename === 'LabeledEvent' ? 'added' : 'removed',
    label: event.label,
  }
  if (event.actor?.avatarUrl) item.authorAvatarUrl = event.actor.avatarUrl
  return item
}

function applyDismissals(items: PrConversationItem[], dismissed: Map<string, GqlReviewBody['state']>): void {
  if (!dismissed.size) return
  for (const item of items) {
    if (item.kind !== 'review' || item.reviewState !== 'DISMISSED') continue
    const previous = dismissed.get(item.id)
    if (previous === 'APPROVED' || previous === 'CHANGES_REQUESTED' || previous === 'COMMENTED') {
      item.previousReviewState = previous
    }
  }
}

export async function readGithubConversation(client: GitHubClient, repo: RepoRef, number: number): Promise<PrConversationItem[]> {
  const items: PrConversationItem[] = []
  const dismissed = new Map<string, GqlReviewBody['state']>()
  let commentsCursor: string | null = null
  let reviewsCursor: string | null = null
  let timelineCursor: string | null = null
  let includeComments = true
  let includeReviews = true
  let includeTimeline = true
  while (includeComments || includeReviews || includeTimeline) {
    const res: PrConversationResponse = await client.graphql<PrConversationResponse>(PR_CONVERSATION_QUERY, {
      owner: repo.owner, repo: repo.repo, number,
      commentsCursor, reviewsCursor, timelineCursor,
      includeComments, includeReviews, includeTimeline,
    })
    const { comments, reviews, timelineItems } = res.repository.pullRequest
    if (comments) {
      for (const node of comments.nodes) {
        if (!node.isMinimized) items.push(commentItem(node, res.viewer.login))
      }
      includeComments = comments.pageInfo.hasNextPage
      commentsCursor = comments.pageInfo.endCursor
    }
    if (reviews) {
      for (const node of reviews.nodes) {
        if (!node.isMinimized && node.state !== 'PENDING') items.push(commentItem(node, res.viewer.login))
      }
      includeReviews = reviews.pageInfo.hasNextPage
      reviewsCursor = reviews.pageInfo.endCursor
    }
    if (timelineItems) {
      for (const event of timelineItems.nodes) {
        if (event.__typename === 'ReviewDismissedEvent') {
          if (event.review) dismissed.set(event.review.id, event.previousReviewState)
        } else {
          items.push(labelItem(event))
        }
      }
      includeTimeline = timelineItems.pageInfo.hasNextPage
      timelineCursor = timelineItems.pageInfo.endCursor
    }
  }
  applyDismissals(items, dismissed)
  return items.sort((a, b) => new Date(a.createdAt).getTime() - new Date(b.createdAt).getTime())
}
