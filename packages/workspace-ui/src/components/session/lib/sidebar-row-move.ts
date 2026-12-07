import { serverConnections } from '@solus/client-core/server-connections'
import type { SessionSidebarStore } from '../../../contexts/workspace/session-sidebar.store.svelte'
import { sessionListStore, type SessionListTarget } from '../../../contexts/workspace/session-list.store.svelte'
import { toasts } from '../../../lib/toasts'
import { impliedOrderKey, planRowOrder, type SidebarOrderSection, type SidebarRowDestination } from './sidebar-order-keys'

interface OrderedRow {
  id: string
  target: SessionListTarget | null
  orderKey: string | null
}

type OrderSource = Pick<SessionSidebarStore, 'sessionRows' | 'pinnedEntries' | 'activeOrderKeyOf' | 'pinOrderKeyOf' | 'sessionIdOfRow'>

function listTarget(serverId: string | null | undefined, sessionId: string | null): SessionListTarget | null {
  return serverId && sessionId ? { serverId, sessionId } : null
}

function orderedRows(sidebar: OrderSource, section: SidebarOrderSection): OrderedRow[] {
  if (section === 'sessions') {
    return sidebar.sessionRows.map((row) => ({
      id: row.key,
      target: listTarget(row.serverId, sidebar.sessionIdOfRow(row)),
      orderKey: sidebar.activeOrderKeyOf(row),
    }))
  }
  return sidebar.pinnedEntries.map(({ pin, row }) => ({
    id: row?.key ?? `pinned:${pin.serverId ?? ''}:${pin.sessionId}`,
    target: listTarget(row?.serverId ?? pin.serverId, pin.sessionId),
    orderKey: sidebar.pinOrderKeyOf(pin),
  }))
}

function isWritable(target: SessionListTarget | null): target is SessionListTarget {
  return !!target && serverConnections.readinessFor(sessionListStore.homeFor(target)).readiness === 'ready'
}

export async function moveSidebarRow(
  sidebar: OrderSource,
  section: SidebarOrderSection,
  movedKey: string,
  destination: SidebarRowDestination,
): Promise<void> {
  const rows = orderedRows(sidebar, section)
  const byId = new Map(rows.map((row) => [row.id, row]))
  const assignments = planRowOrder({
    orderedIds: rows.map((row) => row.id),
    movedId: movedKey,
    target: { id: destination.targetKey, placement: destination.placement },
    keyOf: (id) => byId.get(id)?.orderKey ?? null,
    topKey: section === 'sessions' ? impliedOrderKey(Date.now()) : undefined,
  })
  if (!assignments?.length) return
  const writes = assignments.map(({ id, orderKey }) => ({ target: byId.get(id)?.target ?? null, orderKey }))
  if (!writes.every(({ target }) => isWritable(target))) {
    toasts.error("Couldn't move the session", { description: 'Reconnect to its host to change the order.' })
    return
  }
  try {
    await Promise.all(writes.map(({ target, orderKey }) =>
      sessionListStore.setListOrder(target!, section === 'pinned' ? { pinOrderKey: orderKey } : { activeOrderKey: orderKey })))
  } catch (error) {
    toasts.error("Couldn't move the session", { description: error instanceof Error ? error.message : String(error) })
  }
}
