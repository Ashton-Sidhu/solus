import { markSessionUnread, markSessionViewed } from '../../data/sessions/session-states'
import { actorFor, ownerKeyOf } from '../../admission/actor'
import type { SolusServer } from '../server'

export function registerSessionReadStateHandlers(server: SolusServer): void {
  server.register('setSessionReadState', async (args, ctx) => {
    const [sessionId, viewedAt] = args
    const personKey = ownerKeyOf(actorFor(ctx.principal))
    if (!personKey) return null
    if (viewedAt === null) {
      await markSessionUnread(sessionId, personKey)
      return null
    }
    return markSessionViewed(sessionId, personKey, viewedAt)
  })
}
