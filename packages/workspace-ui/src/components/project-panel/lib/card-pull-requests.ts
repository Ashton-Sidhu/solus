import { repositoryKeyFromRemoteUrl, repositoryKeyOf } from '@solus/contracts/repository-key'
import type { SessionPullRequestLink } from '@solus/contracts/session-pull-requests'
import { projectScopeOf, type IpcContext } from '@solus/contracts/types'
import { repositoryContext } from '../../../contexts/prs/linked-pr'
import type { PullRequest } from '../../../contexts/prs/pull-request.svelte'

export interface CardPullRequest {
  key: string
  pr: PullRequest
  ctx: IpcContext
  otherRepository: string | null
}

export function cardPullRequests(input: {
  branchPr: PullRequest | null
  links: readonly SessionPullRequestLink[]
  projectRepository: string | null | undefined
  primaryRemoteUrl: string | null | undefined
  projectCtx: IpcContext
  prIn: (ctx: IpcContext, number: number) => PullRequest | null
}): CardPullRequest[] {
  const checkoutRepository = input.projectRepository?.toLowerCase()
    ?? (input.primaryRemoteUrl ? repositoryKeyFromRemoteUrl(input.primaryRemoteUrl) : null)
  const cards: CardPullRequest[] = input.branchPr
    ? [{
        key: `${repositoryKeyOf(input.branchPr.baseRepo)}#${input.branchPr.number}`,
        pr: input.branchPr,
        ctx: input.projectCtx,
        otherRepository: null,
      }]
    : []
  for (const link of input.links) {
    const key = `${link.repository}#${link.number}`
    if (cards.some((card) => card.key === key)) continue
    const isCheckoutRepository = link.repository === checkoutRepository
    const ctx = isCheckoutRepository ? input.projectCtx : repositoryContext(input.projectCtx, link.repository)
    const pr = input.prIn(ctx, link.number)
    if (pr?.state !== 'open') continue
    cards.push({
      key,
      pr,
      ctx,
      otherRepository: isCheckoutRepository ? null : link.repository.split('/').slice(1).join('/'),
    })
  }
  return cards
}

export interface PrReferenceParts {
  repository: string | null
  number: string
}

export function prReferenceParts(number: number, otherRepository: string | null): PrReferenceParts {
  return { repository: otherRepository?.split('/').pop() ?? null, number: `#${number}` }
}

export function checksReads(cards: readonly CardPullRequest[]): { ctx: IpcContext; numbers: number[] }[] {
  const byScope = new Map<string, { ctx: IpcContext; numbers: number[] }>()
  for (const card of cards) {
    const scope = projectScopeOf(card.ctx.session)
    const read = byScope.get(scope) ?? { ctx: card.ctx, numbers: [] }
    read.numbers.push(card.pr.number)
    byScope.set(scope, read)
  }
  return [...byScope.values()]
}
