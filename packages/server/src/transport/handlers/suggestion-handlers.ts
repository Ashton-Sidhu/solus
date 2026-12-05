import { standingAllows } from '@solus/contracts/permissions'
import { suggestionDecisionSchema } from '@solus/contracts/session-suggestions'
import type { PromptImageRef, PromptOptions } from '@solus/contracts/types'
import { z } from 'zod'
import { ownerKeyOf } from '../../admission/actor'
import type { Principal } from '../../admission/principal'
import { agentTextOf, attachedFileLines } from '../../execution/sessions/agent-text'
import type { SessionSuggestions } from '../../sharing/session-suggestions'
import type { ShareManager } from '../../sharing/share-manager'
import type { HandlerCtx, SolusServer } from '../server'
import type { StartPromptTurn } from './session-handlers'

const PROMPT_IMAGE_MIME_TYPES = new Set(['image/png', 'image/jpeg', 'image/gif', 'image/webp'])

export interface SuggestionHandlerDeps {
  suggestions: SessionSuggestions
  shares?: Pick<ShareManager, 'standingFor'>
  startPromptTurn: StartPromptTurn
}

export function registerSuggestionHandlers(server: SolusServer, deps: SuggestionHandlerDeps): void {
  const mayPrompt = async (principal: Principal, sessionId: string): Promise<boolean> => {
    if (!deps.shares) return true
    return standingAllows(await deps.shares.standingFor(principal, { kind: 'session', id: sessionId }), 'drive.prompt')
  }
  const nameOf = (handlerCtx: HandlerCtx): string => handlerCtx.actor.user?.displayName ?? 'the owner'

  server.register('sessionSuggestions', async ([ctx], handlerCtx) => {
    const sessionId = ctx.session.sessionId
    if (!sessionId) return []
    const seesAll = await mayPrompt(handlerCtx.principal, sessionId)
    return deps.suggestions.list(sessionId, { key: ownerKeyOf(handlerCtx.actor), seesAll })
  })

  server.register('sessionSuggest', async ([ctx, request], handlerCtx) => {
    const sessionId = ctx.session.sessionId
    if (!sessionId) throw new Error('A suggestion needs a session.')
    const key = ownerKeyOf(handlerCtx.actor)
    if (!key) throw new Error('A suggestion needs a person to come from.')
    return deps.suggestions.suggest(sessionId, { key, name: nameOf(handlerCtx), isGuest: handlerCtx.principal.kind === 'guest' }, request)
  })

  server.register('sessionSuggestionWithdraw', async ([ctx, suggestionId], handlerCtx) => {
    const sessionId = ctx.session.sessionId
    if (!sessionId) return false
    return deps.suggestions.withdraw(sessionId, z.string().min(1).parse(suggestionId), ownerKeyOf(handlerCtx.actor))
  })

  server.register('sessionSuggestionDecide', async ([ctx, suggestionId, decision], handlerCtx) => {
    const sessionId = ctx.session.sessionId
    if (!sessionId) return false
    const id = z.string().min(1).parse(suggestionId)
    if (suggestionDecisionSchema.parse(decision) === 'dismiss') return deps.suggestions.dismiss(sessionId, id, nameOf(handlerCtx))
    const taken = deps.suggestions.take(sessionId, id, nameOf(handlerCtx))
    if (!taken) return false
    const files = taken.attachments.filter((attachment) => !PROMPT_IMAGE_MIME_TYPES.has(attachment.mimeType))
    const images: PromptImageRef[] = taken.attachments
      .filter((attachment) => PROMPT_IMAGE_MIME_TYPES.has(attachment.mimeType))
      .map((attachment) => ({ mimeType: attachment.mimeType, hostPath: attachment.hostPath, name: attachment.name }))
    const options: PromptOptions = {
      prompt: agentTextOf({ shown: taken.text, files: attachedFileLines(files.map((file) => file.hostPath)) }, { author: handlerCtx.actor.user, suggestedBy: taken.author }),
      displayPrompt: taken.text,
      suggestedBy: taken.author,
    }
    if (images.length) options.imageAttachmentRefs = images
    try {
      await deps.startPromptTurn(ctx, options, handlerCtx)
    } catch (error) {
      deps.suggestions.restore(sessionId, id)
      throw error
    }
    return true
  })
}
