import type { SessionArtifact } from '@solus/contracts/session-artifacts'
import type { AgentConversationRef } from '@solus/contracts/types'
import { sessionArtifactItems } from '@solus/client-core/session-artifact-chips'
import { sessionArtifactsStore } from '../../../../contexts/sessions/session-artifacts.store.svelte'

export interface CardCaller {
  sessionId: string | undefined
  serverId: string | undefined
}

const NONE: readonly SessionArtifact[] = []

type LinkedSession = Pick<AgentConversationRef, 'sessionId' | 'serverId'>

function readsOwnList(ref: LinkedSession, caller: CardCaller): boolean {
  if (ref.serverId || !caller.sessionId) return true
  const fromCaller = sessionArtifactItems(sessionArtifactsStore.artifactsFor(caller.sessionId), caller.sessionId, ref.sessionId)
  return fromCaller === null && sessionArtifactsStore.isLoaded(caller.sessionId)
}

export function ensureLinkedArtifacts(ref: LinkedSession, caller: CardCaller): void {
  if (caller.sessionId && caller.serverId && !ref.serverId) sessionArtifactsStore.ensure(caller.serverId, caller.sessionId)
  const ownServerId = ref.serverId ?? caller.serverId
  if (ownServerId && readsOwnList(ref, caller)) sessionArtifactsStore.ensure(ownServerId, ref.sessionId)
}

export function linkedArtifacts(ref: LinkedSession, caller: CardCaller): readonly SessionArtifact[] {
  const fromCaller = caller.sessionId && !ref.serverId
    ? sessionArtifactItems(sessionArtifactsStore.artifactsFor(caller.sessionId), caller.sessionId, ref.sessionId)
    : null
  return fromCaller
    ?? sessionArtifactItems(sessionArtifactsStore.artifactsFor(ref.sessionId), ref.sessionId, ref.sessionId)
    ?? NONE
}
