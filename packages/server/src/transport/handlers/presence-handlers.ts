import { presenceSetComposingRequestSchema, presenceSetEditingRequestSchema, presenceSetFocusRequestSchema, PRESENCE_NO_FOCUS, type PresenceFocus } from '@solus/contracts/presence'
import type { PresenceManager } from '../../presence/presence-manager'
import type { Principal } from '../../admission/principal'
import { presenceRoomOf, workPresence } from '../../presence/presence-manager'
import type { HostEventPublisher } from '../events/host-event-publisher'
import type { SolusServer } from '../server'

export async function publishPresenceRoom(presence: PresenceManager, events: HostEventPublisher, organizationId: string, recipients?: readonly string[]): Promise<void> {
  const snapshot = await presence.hostSnapshot(organizationId)
  const clientIds = recipients ?? presence.clientsIn(organizationId)
  void events.publish(clientIds, 'host.presenceChanged', snapshot)
  for (const [workId, guestClientIds] of presence.workGuestsIn(organizationId)) {
    const audience = guestClientIds.filter((clientId) => clientIds.includes(clientId))
    if (audience.length) void events.publishToRoom({ kind: 'work', id: workId }, audience, 'work.presenceChanged', workPresence(snapshot, workId))
  }
}

export function registerPresenceHandlers(server: SolusServer, deps: {
  presence: PresenceManager
  onHostChanged: (clientId: string) => void
  onSessionChanged: (sessionId: string) => void
}): void {
  server.register('presenceSnapshot', async (_args, ctx) => ({
    clientId: ctx.clientId,
    host: ctx.principal.kind === 'guest' ? { participants: [] } : await deps.presence.hostSnapshot(presenceRoomOf(ctx.principal)),
  }))

  server.register('presenceSetFocus', (args, ctx) => {
    const { focus } = presenceSetFocusRequestSchema.parse(args[0])
    if (deps.presence.setFocus(ctx.clientId, guestScopedFocus(focus, ctx.principal))) deps.onHostChanged(ctx.clientId)
  })

  const composingChanged = (clientId: string, changed: string[]): void => {
    for (const changedSessionId of changed) deps.onSessionChanged(changedSessionId)
    const focus = deps.presence.focusOf(clientId)
    if (focus?.kind === 'session' && changed.includes(focus.sessionId)) deps.onHostChanged(clientId)
  }
  deps.presence.onComposingExpired((clientId, sessionId) => composingChanged(clientId, [sessionId]))

  server.register('presenceSetComposing', (args, ctx) => {
    const { sessionId, isComposing } = presenceSetComposingRequestSchema.parse(args[0])
    composingChanged(ctx.clientId, deps.presence.setComposing(ctx.clientId, sessionId, isComposing))
  })

  deps.presence.onEditingExpired((clientId) => deps.onHostChanged(clientId))
  server.register('presenceSetEditing', (args, ctx) => {
    const { workId, isEditing } = presenceSetEditingRequestSchema.parse(args[0])
    if (deps.presence.setEditing(ctx.clientId, workId, isEditing)) deps.onHostChanged(ctx.clientId)
  })
}

function guestScopedFocus(focus: PresenceFocus, principal: Principal): PresenceFocus {
  if (principal.kind !== 'guest') return focus
  const shared = principal.share.resource
  if (focus.kind === 'session' && shared.kind === 'session' && focus.sessionId === shared.id) return focus
  if (focus.kind === 'work' && shared.kind === 'work' && focus.workId === shared.id) return focus
  return PRESENCE_NO_FOCUS
}
