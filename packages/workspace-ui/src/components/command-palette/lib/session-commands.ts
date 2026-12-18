import { AppWindow, Archive, ArchiveRestore, Check, FolderInput, Mail, MailOpen, Moon, Pin, PinOff, Plus, Search, Sun, Undo2 } from '@lucide/svelte'
import type { SessionSidebarStore } from '../../../contexts/workspace/session-sidebar.store.svelte'
import { hosts } from '../../../contexts/hosts/hosts.svelte'
import { canDriveSession } from '../../../contexts/sharing/resource-roles'
import type { WorkspaceContext } from '../../../contexts/workspace/workspace.context.svelte'
import { requestInputFocus } from '../../../lib/inputFocus'
import { comboHint } from '../../../lib/keybindings/manifest'
import { applySessionSnooze, sessionPinAction, sessionReadToggle, tabSessionLifecycleActions } from '../../session/lib/session-actions'
import type { SidebarSession } from '../../session/lib/sidebar-rows'
import { SNOOZE_CHOICES, snoozeUntilFor } from '../../session/lib/snooze'
import type { Command } from './commands'

export interface CustomSessionSnooze {
  title: string
  confirm: (until: number, note: string) => void
}

const group = 'Current session'

export function sessionStartCommands(workspace: WorkspaceContext): Command[] {
  const sourceId = workspace.focusedSourceId ?? workspace.activeTabId
  return [
    ...(workspace.rootTaskIdFor(sourceId) ? [{
      id: 'new-session-in-task', label: 'New session in current issue', group: 'General', icon: Plus,
      hint: comboHint('global.new-session-in-task'), keywords: ['new session in issue', 'new session in task'],
      run: () => workspace.drafts.openSessionDraft({ sourceId, via: 'palette' }),
    }] : []),
    {
      id: 'new-session-without-task', label: 'New session without issue', group: 'General', icon: Plus,
      hint: comboHint('global.new-session-without-task'), keywords: ['no issue', 'no task'],
      searchOnly: true,
      run: () => workspace.drafts.openSessionDraft({ withoutTask: true, via: 'palette' }),
    },
  ]
}

export function currentSessionCommands(
  workspace: WorkspaceContext,
  sidebar: SessionSidebarStore,
  openCustomSnooze: (snooze: CustomSessionSnooze) => void,
  findInConversation: () => void,
): Command[] {
  const tabId = workspace.focusedChatTabId
  if (!tabId) return []
  const session = workspace.sessionFor(tabId)
  if (!session) return []

  const commands: Command[] = [{
    id: 'find-in-conversation', label: 'Find in conversation', group, icon: Search,
    hint: comboHint('conversation.find'), keywords: ['search current session', 'find messages'],
    run: findInConversation,
  }]
  const sessionWindow = sessionWindowCommand(workspace, tabId, session.id)
  if (sessionWindow) commands.push(sessionWindow)
  const lifecycle = tabSessionLifecycleActions(workspace, sidebar, tabId)
  if (lifecycle?.onUnarchive) return [...commands, {
    id: 'restore-current-session', label: 'Restore session', group, icon: ArchiveRestore,
    keywords: ['unarchive', 'return to list'], run: lifecycle.onUnarchive,
  }]

  const move = moveSessionCommand(workspace, tabId, session)
  if (move) commands.push(move)

  commands.push(...readStatusCommands(workspace, tabId))

  const pinAction = sessionPinAction(sidebar, {
    sessionId: session.id,
    serverId: workspace.serverIdFor(tabId),
    tabId,
    hasAgentSession: !!session.agentSessionId,
    isArchived: false,
  })
  if (pinAction) {
    commands.push({
      id: pinAction.isPinned ? 'unpin-current-session' : 'pin-current-session',
      label: pinAction.isPinned ? 'Unpin session' : 'Pin session',
      group, icon: pinAction.isPinned ? PinOff : Pin,
      run: () => void pinAction.run(),
    })
  }
  if (lifecycle?.onToggleDone) {
    commands.push({
      ...(lifecycle.done
        ? { id: 'reopen-current-session', label: 'Reopen session', icon: Undo2, keywords: ['mark not done', 'unsettle'] }
        : { id: 'complete-current-session', label: 'Complete session', icon: Check, keywords: ['mark done', 'settle'] }),
      group, run: lifecycle.onToggleDone,
    })
  }
  if (lifecycle?.onWake) {
    commands.push({
      id: 'wake-current-session', label: 'Wake session now', group, icon: Sun,
      keywords: ['unsnooze'], run: lifecycle.onWake,
    })
  }
  if (lifecycle?.snoozeRow) {
    commands.push(snoozeCommand(workspace, sidebar, tabId, session.id, lifecycle.snoozeRow, openCustomSnooze))
  }
  if (lifecycle?.onArchive) {
    commands.push({
      id: 'archive-current-session', label: 'Archive session', group, icon: Archive,
      run: lifecycle.onArchive,
    })
  }
  return commands
}

function readStatusCommands(workspace: WorkspaceContext, tabId: string): Command[] {
  const toggle = sessionReadToggle(workspace, tabId)
  if (!toggle) return []
  return [{
    id: 'toggle-session-read', label: toggle.isUnread ? 'Mark session read' : 'Mark session unread',
    group, icon: toggle.isUnread ? MailOpen : Mail, keywords: ['toggle read unread'],
    run: () => {
      toggle.run()
      requestInputFocus({ tabId })
    },
  }]
}

function sessionWindowCommand(workspace: WorkspaceContext, tabId: string, sessionId: string): Command | null {
  if (!workspace.sessionWindows.isSupported) return null
  return {
    id: 'toggle-session-window',
    label: workspace.sessionWindows.isOpen(sessionId) ? 'Return session to main window' : 'Open session in own window',
    group, icon: AppWindow, hint: comboHint('global.toggle-session-window'),
    keywords: ['pop out', 'detach', 'new window', 'separate window'],
    run: () => workspace.toggleSessionWindow(tabId),
  }
}

function moveSessionCommand(workspace: WorkspaceContext, tabId: string, session: { id: string; agentSessionId?: string | null; handoffPending?: boolean }): Command | null {
  const serverId = workspace.serverIdFor(tabId)
  if (!serverId || (!session.agentSessionId && !session.handoffPending) || !hosts.get(serverId).supports('sessionWorkspace')
    || !canDriveSession(serverId, session.id, 'edit')) return null
  return {
    id: 'move-session-to-project', label: 'Move to project…', group, icon: FolderInput,
    keywords: ['folder', 'workspace', 'recover', 'no project'],
    run: () => { workspace.ui.sessionWorkspace = { sessionId: session.id, serverId } },
  }
}

function snoozeCommand(
  workspace: WorkspaceContext,
  sidebar: SessionSidebarStore,
  tabId: string,
  sessionId: string,
  row: SidebarSession,
  openCustomSnooze: (snooze: CustomSessionSnooze) => void,
): Command {
  const { key, title } = row
  const snooze = (until: number, note = '') => {
    const current = workspace.sessionFor(tabId)
    const currentRow = tabSessionLifecycleActions(workspace, sidebar, tabId)?.snoozeRow
    if (current?.id !== sessionId || currentRow?.key !== key) {
      requestInputFocus()
      return
    }
    applySessionSnooze(workspace, sidebar, [
      ...sidebar.pinnedRows, ...sidebar.sessionRows, ...sidebar.sharedRows, ...sidebar.workingRows, ...sidebar.cloudRows,
    ], [key], until, note, (next) => {
      if (next) void sidebar.openRow(next)
      else workspace.drafts.openSessionDraft({ freshTask: true, via: 'palette' })
    })
  }

  return {
    id: 'snooze-current-session', label: 'Snooze session…', group, icon: Moon,
    searchChildren: true,
    children: [
      ...SNOOZE_CHOICES.map((choice) => ({
        id: 'snooze-current-session:' + choice.preset,
        label: 'Snooze: ' + choice.label,
        keywords: ['snooze ' + choice.label],
        group,
        run: () => snooze(snoozeUntilFor(choice.preset)),
      })),
      {
        id: 'snooze-current-session:custom',
        label: 'Snooze: Pick date and time…',
        group,
        run: () => openCustomSnooze({ title, confirm: snooze }),
      },
    ],
  }
}
