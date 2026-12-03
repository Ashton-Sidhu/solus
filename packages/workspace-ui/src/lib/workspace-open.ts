import type {
  AgentId,
  DetectedEditor,
  EditorId,
  HostOperatingSystem,
  OpenWorkspaceTargetRequest,
  TerminalAppId,
  WorkspaceTargetAction,
  WorkspaceTargetLocation,
} from '@solus/contracts/types'
import { remoteEditorFileUrl } from '@solus/contracts/local-editor-links'
import { hostPolicy } from '@solus/client-core/host-policy'
import { localApi } from '@solus/client-core/local-api'
import { serverConnections } from '@solus/client-core/server-connections'
import { forwardedHostsStore } from '../components/connections/forwarded-hosts.store.svelte'
import { toolsStore } from '../contexts/app/tools.store.svelte'
import type { Host } from '../contexts/hosts/host.svelte'
import { hosts } from '../contexts/hosts/hosts.svelte'
import { REMOTE_EDITOR_IDS, remoteEditorLink, remoteSshCommandLine, type RemoteSshCopyAction, type SshTarget } from './remote-editor-link'
import { remoteEditorTarget } from './remote-editor-target'
import { toasts } from './toasts'

const WEB_REMOTE_GUI_EDITORS: readonly DetectedEditor[] = REMOTE_EDITOR_IDS.map((id) => ({
  id,
  name: id === 'vscode' ? 'VS Code' : id === 'cursor' ? 'Cursor' : 'Zed',
  isTerminal: false,
  binPath: null,
}))

export type WorkspaceOpenUnavailableReason =
  | 'loading'
  | 'desktop-required'
  | 'no-ssh-target'
  | 'no-apps'
  | null

export interface WorkspaceOpenState {
  isLocal: boolean
  isLoading: boolean
  /** The installed apps of a host could not be read. */
  hasToolsError: boolean
  hasDesktop: boolean
  canOpenTerminal: boolean
  canCopySshCommand: boolean
  remoteOs: HostOperatingSystem | undefined
  installationId: string | undefined
  sshTarget: SshTarget | undefined
  editors: readonly DetectedEditor[]
  unavailableReason: WorkspaceOpenUnavailableReason
}

export function canLaunchRemoteGuiEditor(): boolean {
  if (localApi.getPlatform() !== 'web') return true
  const { userAgent, maxTouchPoints } = navigator
  const isTabletWithDesktopUserAgent = maxTouchPoints > 1 && /Macintosh/.test(userAgent)
  return !isTabletWithDesktopUserAgent && !/Android|iPad|iPhone|iPod/i.test(userAgent)
}

function localWorkspaceOpenState(serverId: string, readTools: boolean, hasDesktop: boolean): WorkspaceOpenState {
  const sessionHost = hosts.get(serverId)
  const tools = readTools && hasDesktop ? sessionHost.tools : undefined
  const isLoading = tools?.state === 'loading'
  const hasToolsError = tools?.state === 'error'
  const canUse = sessionHost.me.may('host.use')
  const canOpenTerminal = hasDesktop && canUse && sessionHost.me.may('host.terminal')
  const canOpenGui = hasDesktop && canUse && sessionHost.me.may('host.local.window')
  const editors = tools?.state === 'ready'
    ? tools.value.editors.filter((editor) => (editor.isTerminal ? canOpenTerminal : canOpenGui))
    : []
  let unavailableReason: WorkspaceOpenUnavailableReason = null
  if (!hasDesktop) unavailableReason = 'desktop-required'
  else if (isLoading) unavailableReason = 'loading'
  else if (!canOpenTerminal && editors.length === 0) unavailableReason = 'no-apps'
  return {
    isLocal: true,
    isLoading,
    hasToolsError,
    hasDesktop,
    canOpenTerminal,
    canCopySshCommand: false,
    remoteOs: undefined,
    installationId: undefined,
    sshTarget: undefined,
    editors,
    unavailableReason,
  }
}

function remoteGuiEditors(
  canUseRemote: boolean,
  sshTarget: SshTarget | undefined,
  hasDesktop: boolean,
  deviceTools: Host['tools'] | undefined,
): readonly DetectedEditor[] {
  if (!canUseRemote || !sshTarget || !canLaunchRemoteGuiEditor()) return []
  if (!hasDesktop) return WEB_REMOTE_GUI_EDITORS
  if (deviceTools?.state !== 'ready') return []
  return deviceTools.value.editors.filter((editor) => REMOTE_EDITOR_IDS.some((id) => id === editor.id))
}

function remoteUnavailableReason(input: {
  infoLoading: boolean
  isLoading: boolean
  sshTarget: SshTarget | undefined
  hasDesktop: boolean
  canOpenTerminal: boolean
  canCopySshCommand: boolean
  editorCount: number
}): WorkspaceOpenUnavailableReason {
  if (input.infoLoading) return 'loading'
  if (!input.sshTarget) return 'no-ssh-target'
  if (!input.hasDesktop && !canLaunchRemoteGuiEditor() && !input.canCopySshCommand) return 'desktop-required'
  if (!input.isLoading && !input.canOpenTerminal && !input.canCopySshCommand && input.editorCount === 0) return 'no-apps'
  return null
}

function detectRemoteOs(sessionHost: Host, installationId: string | undefined): HostOperatingSystem | undefined {
  const device = hosts.device
  const forward = device && installationId
    ? forwardedHostsStore.hostsFor(device.id)?.find((entry) => entry.installationId === installationId && entry.route.source === 'ssh')
    : undefined
  if (forward?.os) return forward.os
  const platform = sessionHost.capabilityRecord?.platform
  if (platform === 'win32') return 'windows'
  if (platform === 'darwin') return 'macos'
  if (platform === 'linux') return 'linux'
  return undefined
}

function remoteTerminalEditors(
  canOpenTerminal: boolean,
  remoteTools: Host['tools'] | undefined,
): readonly DetectedEditor[] {
  if (!canOpenTerminal || remoteTools?.state !== 'ready') return []
  return remoteTools.value.editors.filter((editor) => editor.isTerminal)
}

function remoteWorkspaceOpenState(serverId: string, readTools: boolean, hasDesktop: boolean): WorkspaceOpenState {
  const device = hosts.device
  const sessionHost = hosts.get(serverId)
  const info = sessionHost.serverInfo
  const infoReady = info.state === 'ready'
  const installationId = infoReady ? info.value.installationId : undefined
  const sshTarget = infoReady ? remoteEditorTarget(info.value) : undefined
  const remoteOs = detectRemoteOs(sessionHost, installationId)
  const canUseRemote = infoReady && sessionHost.me.may('host.use') && sessionHost.me.may('host.files.read')
  const canUseSsh = canUseRemote && Boolean(sshTarget)
  const canOpenTerminal = canUseSsh && hasDesktop && Boolean(device?.me.may('host.terminal'))
  const canCopySshCommand = canUseSsh && !hasDesktop

  const deviceTools = readTools && hasDesktop && sshTarget ? device?.tools : undefined
  const remoteTools = readTools && canOpenTerminal ? sessionHost.tools : undefined
  const toolStates = [deviceTools?.state, remoteTools?.state]
  const isLoading = [info.state, ...toolStates].includes('loading')
  const hasToolsError = toolStates.includes('error')

  const editors = [
    ...remoteGuiEditors(canUseRemote, sshTarget, hasDesktop, deviceTools),
    ...remoteTerminalEditors(canOpenTerminal, remoteTools),
  ]

  return {
    isLocal: false,
    isLoading,
    hasToolsError,
    hasDesktop,
    canOpenTerminal,
    canCopySshCommand,
    remoteOs,
    installationId,
    sshTarget,
    editors,
    unavailableReason: remoteUnavailableReason({
      infoLoading: info.state === 'loading',
      isLoading,
      sshTarget,
      hasDesktop,
      canOpenTerminal,
      canCopySshCommand,
      editorCount: editors.length,
    }),
  }
}

/**
 * Resolves what apps and terminal actions can open a path on `serverId`.
 * GUI editors and terminal apps come from `hosts.device` (this machine);
 * terminal editors (Vim, Neovim, Helix, Emacs) come from the session's host.
 */
export function workspaceOpenState(serverId: string | undefined, options: { readTools?: boolean } = {}): WorkspaceOpenState {
  const readTools = options.readTools ?? true
  const hasDesktop = !!hosts.device?.hasDesktopHandlers
  if (!serverId) {
    return {
      isLocal: false,
      isLoading: false,
      hasToolsError: false,
      hasDesktop,
      canOpenTerminal: false,
      canCopySshCommand: false,
      remoteOs: undefined,
      installationId: undefined,
      sshTarget: undefined,
      editors: [],
      unavailableReason: 'no-ssh-target',
    }
  }
  return hostPolicy.isClientMachine(serverId)
    ? localWorkspaceOpenState(serverId, readTools, hasDesktop)
    : remoteWorkspaceOpenState(serverId, readTools, hasDesktop)
}

export function workspaceOpenUnavailableMessage(reason: WorkspaceOpenUnavailableReason): string | undefined {
  if (reason === 'loading') return 'Checking host connection…'
  if (reason === 'no-ssh-target') return 'No SSH target is available for this host'
  if (reason === 'desktop-required') return 'Open this session in the desktop app to launch local apps'
  if (reason === 'no-apps') return 'No supported editor is installed on this device'
  return undefined
}

function targetLocation(state: WorkspaceOpenState): WorkspaceTargetLocation | null {
  if (state.isLocal) return { kind: 'local' }
  if (!state.installationId) return null
  const location: Extract<WorkspaceTargetLocation, { kind: 'remote' }> = {
    kind: 'remote',
    installationId: state.installationId,
  }
  if (state.remoteOs) location.os = state.remoteOs
  if (state.sshTarget) location.fallbackSshTarget = state.sshTarget
  return location
}

/**
 * Whether a remote GUI editor opens through its SSH link, which names one
 * folder. The desktop app runs the editor's own command instead when this
 * device has it, and the command takes every folder of the session.
 */
export function workspaceEditorOpensByLink(state: WorkspaceOpenState, editor: DetectedEditor | undefined): boolean {
  return !editor?.isTerminal && !(state.hasDesktop && editor?.binPath)
}

async function copySshCommand(target: SshTarget, action: RemoteSshCopyAction): Promise<boolean> {
  const command = remoteSshCommandLine(target, action)
  const clipboard = globalThis.navigator?.clipboard
  if (!command || !clipboard?.writeText) {
    toasts.error('Could not copy the SSH command.')
    return false
  }
  try {
    await clipboard.writeText(command)
    toasts.success('SSH command copied')
    return true
  } catch {
    toasts.error('Could not copy the SSH command.')
    return false
  }
}

async function launchTerminalRequest(
  request: OpenWorkspaceTargetRequest,
  fallbackTerminalId: TerminalAppId | null,
): Promise<boolean> {
  const device = hosts.device
  if (!device?.hasDesktopHandlers) return false
  try {
    const launched = await serverConnections.apiFor(device.id).openWorkspaceTarget(request)
    if (!launched) {
      toasts.error('Could not open the terminal. Check that the terminal and tmux are installed.')
    } else if (localApi.getPlatform() === 'linux') {
      toasts.info('Command sent to the terminal. Switch to its window to continue.')
    }
    void toolsStore.refreshResolvedTerminal(fallbackTerminalId)
    return launched
  } catch (error) {
    toasts.error(error instanceof Error ? error.message : 'Could not open the terminal.')
    return false
  }
}

export async function openWorkspaceTerminal(input: {
  serverId: string
  cwd: string
  sessionId?: string
  fallbackTerminalId?: TerminalAppId | null
}): Promise<boolean> {
  const state = workspaceOpenState(input.serverId)
  if (state.canOpenTerminal) {
    const location = targetLocation(state)
    if (!location) return false
    const fallbackTerminalId = input.fallbackTerminalId ?? null
    const action: Extract<WorkspaceTargetAction, { kind: 'terminal' }> = { kind: 'terminal', cwd: input.cwd }
    if (input.sessionId) action.sessionId = input.sessionId
    return launchTerminalRequest({ location, action, fallbackTerminalId }, fallbackTerminalId)
  }
  if (state.canCopySshCommand && state.sshTarget) {
    return copySshCommand(state.sshTarget, { kind: 'terminal', cwd: input.cwd })
  }
  return false
}

export async function openWorkspaceAgentSession(input: {
  serverId: string
  cwd: string
  agentId: AgentId
  agentSessionId: string | null
  sessionId?: string
  fallbackTerminalId?: TerminalAppId | null
}): Promise<boolean> {
  const state = workspaceOpenState(input.serverId)
  if (state.canOpenTerminal) {
    const location = targetLocation(state)
    if (!location) return false
    const fallbackTerminalId = input.fallbackTerminalId ?? null
    const action: Extract<WorkspaceTargetAction, { kind: 'agent-session' }> = {
      kind: 'agent-session',
      cwd: input.cwd,
      agentId: input.agentId,
      agentSessionId: input.agentSessionId,
    }
    if (input.sessionId) action.sessionId = input.sessionId
    return launchTerminalRequest({ location, action, fallbackTerminalId }, fallbackTerminalId)
  }
  if (state.canCopySshCommand && state.sshTarget) {
    return copySshCommand(state.sshTarget, {
      kind: 'agent-session',
      cwd: input.cwd,
      agentId: input.agentId,
      agentSessionId: input.agentSessionId,
    })
  }
  return false
}

export async function openWorkspaceEditor(input: {
  serverId: string
  editorId: EditorId
  filePaths: readonly string[]
  cwd?: string
  isFolder?: boolean
  fallbackTerminalId?: TerminalAppId | null
}): Promise<boolean> {
  if (input.filePaths.length === 0) return false
  const state = workspaceOpenState(input.serverId)
  const editor = state.editors.find((item) => item.id === input.editorId)
  if (!editor) return false

  // A link names one folder; more than one goes to the editor's command on the desktop app.
  const opensByLink = !state.isLocal && workspaceEditorOpensByLink(state, editor)
  if (!state.isLocal && !editor.isTerminal && (opensByLink || input.filePaths.length === 1)) {
    const linkKind = input.isFolder === undefined ? undefined : input.isFolder ? 'folder' : 'file'
    const link = state.sshTarget
      ? remoteEditorLink(input.editorId, state.sshTarget, input.filePaths[0], linkKind)
      : null
    const safeLink = link && remoteEditorFileUrl(link)
    return !!safeLink && await localApi.openExternal(safeLink)
  }

  const device = hosts.device
  const location = targetLocation(state)
  if (!device?.hasDesktopHandlers || !location) return false
  const fallbackTerminalId = input.fallbackTerminalId ?? null
  const action: Extract<WorkspaceTargetAction, { kind: 'editor' }> = {
    kind: 'editor',
    editorId: input.editorId,
    filePaths: [...input.filePaths],
  }
  if (input.cwd) action.cwd = input.cwd
  const opened = await serverConnections.apiFor(device.id).openWorkspaceTarget({
    location,
    action,
    fallbackTerminalId,
  })
  if (opened && editor.isTerminal) {
    void toolsStore.refreshResolvedTerminal(fallbackTerminalId)
  }
  return opened
}
