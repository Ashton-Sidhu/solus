import { tick } from 'svelte'
import { on } from 'svelte/events'
import { SvelteMap } from 'svelte/reactivity'
import { accountStore, getSessionSidebarStore, getWorkspaceContext, serversStore } from '../../../contexts'
import { sessionListStore } from '../../../contexts/workspace/session-list.store.svelte'
import { requestInputFocus } from '../../../lib/inputFocus'
import { getKeybindingsContext } from '../../../lib/keybindings/dispatcher.svelte'
import { effectiveCombo } from '../../../lib/keybindings/editing'
import { eventMatches, isMac } from '../../../lib/keybindings/match'
import { useKeybinding } from '../../../lib/keybindings/use-keybinding.svelte'
import { toasts } from '../../../lib/toasts'
import type { SidebarSession } from './sidebar-rows'

const SHOW_DELAY_MS = 200
const NEXT = 'global.next-recent-session'
const PREVIOUS = 'global.prev-recent-session'

interface RecentSession {
  sessionId: string
  row: SidebarSession
}

export function useRecentSessionSwitcher() {
  const workspace = getWorkspaceContext()
  const sidebar = getSessionSidebarStore()
  const keys = getKeybindingsContext()
  const scope = $derived(JSON.stringify([accountStore.person?.origin, accountStore.person?.userId, serversStore.activeOrganizationId]))
  const focusedTabId = $derived(workspace.focusedChatTabId)
  const currentId = $derived.by(() => {
    if (!focusedTabId || workspace.router.at('settings')) return null
    const sessionId = workspace.tabs[focusedTabId]?.sessionId
    return sessionId && !workspace.sessionWindows.isOpen(sessionId) ? sessionId : null
  })

  const visits = new SvelteMap<string, string>()
  let visitScope = ''
  let stopListening: (() => void) | undefined
  let choices = $state.raw<RecentSession[]>([])
  let selected = $state(0)
  let shown = $state(false)

  function cancel() {
    stopListening?.()
    stopListening = undefined
    choices = []
    shown = false
  }

  $effect(() => {
    if (scope !== visitScope) {
      visitScope = scope
      visits.clear()
    }
    if (currentId && focusedTabId) {
      visits.delete(currentId)
      visits.set(currentId, focusedTabId)
    }
    return cancel
  })

  const availableSessions = $derived.by(() => {
    const rows = new Map<string, SidebarSession>()
    for (const row of sidebar.activeRows) {
      const sessionId = sidebar.sessionIdOfRow(row)
      if (!sessionId || !visits.has(sessionId) || workspace.sessionWindows.isOpen(sessionId)) continue
      if (sessionListStore.stateFor(sessionId)?.archivedAt != null) continue
      if (!rows.has(sessionId) || row.tabIds[0] === visits.get(sessionId)) rows.set(sessionId, row)
    }
    return Array.from(visits.keys()).reverse().flatMap(sessionId => {
      const row = rows.get(sessionId)
      return row ? [{ sessionId, row }] : []
    })
  })

  async function commit() {
    const target = choices[selected]
    cancel()
    if (!target || target.sessionId === currentId || scope !== visitScope) return
    const { sessionId } = target
    const row = availableSessions.find(entry => entry.sessionId === sessionId)?.row
    if (!row) return
    const origin = currentId
    const originalScope = scope
    try {
      await sidebar.selectTask(row, () => scope === originalScope && (currentId === origin || currentId === sessionId))
      await tick()
      if (scope !== originalScope) return
      const tabId = workspace.tabIdForSession(sessionId, row.tabIds[0])
      if (!tabId) return
      if (workspace.activeTabId === tabId && workspace.showsConversation) {
        workspace.router.focusPane(workspace.router.leadingPane.id)
      }
      if (workspace.focusedChatTabId === tabId) requestInputFocus({ tabId })
    } catch (error) {
      toasts.error("Couldn't open session", { description: error instanceof Error ? error.message : String(error) })
    }
  }

  function move(delta: 1 | -1) {
    if (choices.length) {
      selected = (selected + delta + choices.length) % choices.length
      shown = true
      return
    }
    const atCurrent = availableSessions[0]?.sessionId === currentId
    if (availableSessions.length <= (atCurrent ? 1 : 0)) return
    choices = availableSessions
    selected = !atCurrent ? 0 : delta === 1 ? 1 : choices.length - 1
    const combo = effectiveCombo(delta === 1 ? NEXT : PREVIOUS, keys.overrides)
    if (combo?.ctrl || (combo?.mod && !isMac)) stopListening = listenForRelease()
    else void commit()
  }

  useKeybinding(NEXT, () => move(1))
  useKeybinding(PREVIOUS, () => move(-1))

  function listenForRelease() {
    const timer = setTimeout(() => { shown = true }, SHOW_DELAY_MS)
    const offKeydown = on(window, 'keydown', event => {
      if (event.key === 'Escape') {
        event.preventDefault()
        event.stopImmediatePropagation()
        cancel()
      } else if (event.key !== 'Shift' && event.key !== 'Control') {
        const matches = ([NEXT, PREVIOUS] as const).some(id => {
          const combo = effectiveCombo(id, keys.overrides)
          return combo && eventMatches(event, combo)
        })
        if (!matches) cancel()
      }
    }, { capture: true })
    const offKeyup = on(window, 'keyup', event => {
      if (event.key === 'Control' && !event.ctrlKey) void commit()
    }, { capture: true })
    const offBlur = on(window, 'blur', cancel)
    const offPointer = on(window, 'pointerdown', cancel, { capture: true })
    return () => {
      clearTimeout(timer)
      offKeydown()
      offKeyup()
      offBlur()
      offPointer()
    }
  }

  return {
    get choices() { return shown ? choices : [] },
    get selected() { return selected },
    sidebar,
  }
}
