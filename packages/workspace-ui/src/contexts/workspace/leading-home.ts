import { CHAT_ROUTE, type RouteRef } from './routing/route-registry'

export interface LeadingHomeInput {
  hasTabs: boolean
  leadingBase: RouteRef | null
  drafts: ReadonlyMap<string, { id: string }>
  composingDraftIds: ReadonlySet<string>
  createDraft: () => { id: string }
}

export function leadingHomeRoute(input: LeadingHomeInput): RouteRef {
  if (input.hasTabs) return CHAT_ROUTE
  const { leadingBase } = input
  if (leadingBase?.name === 'draft' && input.drafts.has(leadingBase.params.draftId)) {
    return leadingBase
  }
  let covered: { id: string } | null = null
  for (const draft of input.drafts.values()) {
    if (!input.composingDraftIds.has(draft.id)) covered = draft
  }
  const draft = covered ?? input.createDraft()
  return { name: 'draft', params: { draftId: draft.id } }
}

export interface ReturnRouteInput {
  hasTabs: boolean
  hasTabForSession: (sessionId: string) => boolean
  drafts: ReadonlyMap<string, { id: string }>
  composingDraftIds: ReadonlySet<string>
}

export function canReturnToRoute(ref: RouteRef, input: ReturnRouteInput): boolean {
  if (ref.name === 'chat') {
    return ref.params.sessionId ? input.hasTabForSession(ref.params.sessionId) : input.hasTabs
  }
  if (ref.name === 'draft') {
    return input.drafts.has(ref.params.draftId) && !input.composingDraftIds.has(ref.params.draftId)
  }
  return true
}
