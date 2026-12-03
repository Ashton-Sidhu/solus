import { beforeEach, expect, mock, spyOn, test } from 'bun:test'
import type { DetectedEditor, IpcContext, OpenWorkspaceTargetRequest } from '@solus/contracts/types'
import type { Permission } from '@solus/contracts/permissions'
import type { LocalFileCopyAction, LocalFileCopyResult } from '@solus/contracts/local-file-copy'
import type { AssetCreateUrlRequest } from '@solus/contracts/rpc'
import { remoteEditorFileUrl } from '@solus/contracts/local-editor-links'
import { SvelteRunes } from './helpers/svelte-runes'

let isLocal = false
let permissions: Permission[] = []
let devicePermissions: Permission[] = []
let advertisedTarget: { host: string; user: string } | undefined
let savedTarget: string | undefined
let isReady = true
let platform = 'darwin'
let copyResult: LocalFileCopyResult
let origin = 'https://box.example'
let deviceEditors: DetectedEditor[] = []
let remoteEditors: DetectedEditor[] = []

const openExternal = mock(async (_url: string) => true)
const openDesktopFile = mock(async (_path: string, _action: 'open' | 'reveal') => true)
const showLocalFileCopy = mock(async (_name: string, _data: ArrayBuffer, _action: LocalFileCopyAction) => copyResult)
const assetCreateUrl = mock(async (_ctx: IpcContext | undefined, _request: AssetCreateUrlRequest) => ({ relativeUrl: '/api/assets/file.signature', expiresAt: 42 }))
const openWorkspaceTarget = mock(async (_request: OpenWorkspaceTargetRequest) => true)
const refreshResolvedTerminal = mock(async () => null)
const progressError = mock(() => {})
const toastSuccess = mock(() => {})
const toastError = mock(() => {})

const fileActionsDirectory = `${import.meta.dir}/../../packages/workspace-ui/src/components/files/lib`
mock.module(Bun.resolveSync('@solus/client-core/host-policy', fileActionsDirectory), () => ({ hostPolicy: { isClientMachine: () => isLocal } }))
mock.module(Bun.resolveSync('@solus/client-core/local-api', fileActionsDirectory), () => ({
  localApi: { getPlatform: () => platform, openExternal, get showLocalFileCopy() { return platform === 'web' ? undefined : showLocalFileCopy } },
}))
mock.module(Bun.resolveSync('@solus/client-core/server-connections', fileActionsDirectory), () => ({
  serverConnections: {
    httpOriginFor: () => origin,
    apiFor: () => ({ openWorkspaceTarget }),
  },
}))
mock.module('@solus/workspace-ui/contexts/app/tools.store.svelte', () => ({
  toolsStore: { refreshResolvedTerminal },
}))
mock.module('@solus/workspace-ui/contexts/hosts/hosts.svelte', () => ({
  hosts: {
    get: () => ({
      id: 'remote',
      serverInfo: isReady
        ? { state: 'ready', value: { installationId: 'remote', sshTarget: advertisedTarget } }
        : { state: 'loading' },
      hasDesktopHandlers: isLocal,
      capabilityRecord: { platform: 'linux' },
      me: { may: (permission: Permission) => permissions.includes(permission) },
      get tools() { return { state: 'ready', value: { editors: isLocal ? deviceEditors : remoteEditors, terminals: [] } } },
    }),
    get device() {
      return platform === 'web'
        ? null
        : {
            id: 'viewer',
            hasDesktopHandlers: true,
            me: { may: (permission: Permission) => devicePermissions.includes(permission) },
            tools: { state: 'ready', value: { editors: deviceEditors, terminals: [] } },
          }
    },
  },
}))
mock.module('@solus/workspace-ui/components/connections/forwarded-hosts.store.svelte', () => ({
  forwardedHostsStore: {
    hostsFor: (serverId: string) => serverId === 'viewer' && savedTarget
      ? [{ installationId: 'remote', sshTarget: savedTarget, route: { source: 'ssh' }, os: 'linux' }]
      : [],
  },
}))
mock.module('@solus/workspace-ui/lib/toasts', () => ({
  toasts: {
    error: toastError,
    success: toastSuccess,
    info: mock(() => {}),
    progress: () => ({ error: progressError, success: mock(() => {}) }),
  },
}))

const { fileOpenRoute, openFileAction } = await import('@solus/workspace-ui/components/files/lib/file-open-actions')
const { openWorkspaceAgentSession, openWorkspaceEditor, openWorkspaceTerminal, workspaceOpenState } = await import('@solus/workspace-ui/lib/workspace-open')
const { remoteEditorLink, remoteSshCommandLine, savedEditorSshTarget } = await import('@solus/workspace-ui/lib/remote-editor-link')
const target = {
  serverId: 'remote', cwd: '/work', path: 'src/app.ts',
  api: { openDesktopFile, assetCreateUrl }, ctx: {} as IpcContext,
}

beforeEach(() => {
  isLocal = false
  isReady = true
  platform = 'darwin'
  copyResult = 'done'
  origin = 'https://box.example'
  permissions = ['host.use', 'host.files.read']
  devicePermissions = ['host.use', 'host.terminal', 'host.local.window']
  advertisedTarget = { host: 'box.tail.ts.net', user: 'dev' }
  savedTarget = undefined
  deviceEditors = [{ id: 'cursor', name: 'Cursor', isTerminal: false, binPath: '/bin/cursor' }]
  remoteEditors = []
  openExternal.mockClear()
  openDesktopFile.mockClear()
  openWorkspaceTarget.mockClear()
  refreshResolvedTerminal.mockClear()
  showLocalFileCopy.mockClear()
  assetCreateUrl.mockClear()
  progressError.mockClear()
  toastSuccess.mockClear()
  toastError.mockClear()
})

test('Open with uses the saved SSH alias, excludes uninstalled editors, and never downloads a copy', async () => {
  savedTarget = 'studio'
  const route = fileOpenRoute('remote')
  expect(route).toMatchObject({ kind: 'ssh', target: { host: 'studio' } })
  // Only Cursor is installed on this desktop; VS Code and Zed must not appear.
  expect(route?.editors.map((e) => e.id)).toEqual(['cursor'])
  await openFileAction({ editorId: 'vim' }, target)
  await openFileAction({ editorId: 'cursor' }, target)
  expect(openExternal.mock.calls).toEqual([['cursor://vscode-remote/ssh-remote+studio/work/src/app.ts:1:1']])
  expect(openDesktopFile).not.toHaveBeenCalled()
  expect(openWorkspaceTarget).not.toHaveBeenCalled()
  expect(assetCreateUrl).not.toHaveBeenCalled()
})

test('remote terminal editors reported by the session host open over SSH via openWorkspaceTarget', async () => {
  savedTarget = 'studio'
  deviceEditors = []
  remoteEditors = [{ id: 'nvim', name: 'Neovim', isTerminal: true, binPath: '/usr/bin/nvim' }]
  const route = fileOpenRoute('remote')
  // Desktop must NOT invent VS Code when no GUI editor is installed; it shows only remote Neovim.
  expect(route?.editors.map((e) => e.id)).toEqual(['nvim'])
  await openFileAction({ editorId: 'nvim' }, target)
  expect(openExternal).not.toHaveBeenCalled()
  expect(openWorkspaceTarget.mock.calls).toEqual([[{
    location: { kind: 'remote', installationId: 'remote', os: 'linux', fallbackSshTarget: { host: 'studio' } },
    action: { kind: 'editor', editorId: 'nvim', filePaths: ['/work/src/app.ts'], cwd: '/work' },
    fallbackTerminalId: null,
  }]])
})

test('custom SSH ports and Windows drive paths work for VS Code/Cursor links and PowerShell SSH commands', () => {
  const parsed = savedEditorSshTarget('alice@studio.example:2222')
  expect(parsed).toEqual({ host: 'studio.example', user: 'alice', port: 2222 })
  const zedLink = remoteEditorLink('zed', parsed!, '/srv/repo', 'folder')
  expect(zedLink).toBe('zed://ssh/alice@studio.example:2222/srv/repo')
  expect(remoteEditorFileUrl(zedLink!)).toBe(zedLink)
  const vscodeLink = remoteEditorLink('vscode', parsed!, '/srv/repo/app.ts', 'file')
  expect(vscodeLink).toBe('vscode://vscode-remote/ssh-remote+alice%40studio.example%3A2222/srv/repo/app.ts:1:1')
  expect(remoteEditorFileUrl(vscodeLink!)).toBe(vscodeLink)

  const winVsCode = remoteEditorLink('vscode', { host: 'winbox', user: 'dev' }, 'C:\\work\\my app\\main.ts', 'file')
  expect(winVsCode).toBe('vscode://vscode-remote/ssh-remote+dev%40winbox/C:/work/my%20app/main.ts:1:1')
  expect(remoteEditorFileUrl(winVsCode!)).toBe(winVsCode)
  expect(remoteEditorLink('zed', { host: 'winbox', user: 'dev' }, 'C:\\work\\main.ts', 'file')).toBe('zed://ssh/dev@winbox/C:/work/main.ts:1:1')

  const winCopy = remoteSshCommandLine({ host: 'winbox', user: 'dev', port: 2222 }, { kind: 'terminal', cwd: 'C:\\work' })
  expect(winCopy).toContain('ssh -t -p 2222 dev@winbox')
  expect(winCopy).toContain('powershell -NoLogo -NoExit -EncodedCommand ')
})

test('remote terminal and session resume launch over SSH on desktop and copy an SSH command on web', async () => {
  savedTarget = 'dev@studio:2222'
  expect(await openWorkspaceTerminal({ serverId: 'remote', cwd: '/srv/work', sessionId: 's1', fallbackTerminalId: 'ghostty' })).toBe(true)
  expect(await openWorkspaceAgentSession({
    serverId: 'remote', cwd: '/srv/work', agentId: 'claude-code', agentSessionId: 'abc-123', sessionId: 's1', fallbackTerminalId: 'ghostty',
  })).toBe(true)
  expect(openWorkspaceTarget.mock.calls).toEqual([
    [{
      location: { kind: 'remote', installationId: 'remote', os: 'linux', fallbackSshTarget: { host: 'studio', user: 'dev', port: 2222 } },
      action: { kind: 'terminal', cwd: '/srv/work', sessionId: 's1' },
      fallbackTerminalId: 'ghostty',
    }],
    [{
      location: { kind: 'remote', installationId: 'remote', os: 'linux', fallbackSshTarget: { host: 'studio', user: 'dev', port: 2222 } },
      action: { kind: 'agent-session', cwd: '/srv/work', agentId: 'claude-code', agentSessionId: 'abc-123', sessionId: 's1' },
      fallbackTerminalId: 'ghostty',
    }],
  ])

  platform = 'web'
  const copied: string[] = []
  const originalClipboard = Object.getOwnPropertyDescriptor(navigator, 'clipboard')
  Object.defineProperty(navigator, 'clipboard', {
    value: { writeText: async (text: string) => { copied.push(text) } },
    configurable: true,
  })
  try {
    expect(workspaceOpenState('remote').canCopySshCommand).toBe(true)
    expect(await openWorkspaceAgentSession({
      serverId: 'remote', cwd: '/srv/work', agentId: 'codex', agentSessionId: 'th-9',
    })).toBe(true)
    expect(copied[0]).toContain('ssh -t dev@box.tail.ts.net')
    expect(copied[0]).toContain('codex resume')
    expect(copied[0]).toContain('th-9')
  } finally {
    if (originalClipboard) Object.defineProperty(navigator, 'clipboard', originalClipboard)
    else Reflect.deleteProperty(navigator, 'clipboard')
  }
})

test('the Environment panel opens the worktree in Zed with the saved SSH alias alone and hides uninstalled editors', async () => {
  advertisedTarget = undefined
  savedTarget = 'studio'
  deviceEditors = [{ id: 'zed', name: 'Zed', isTerminal: false, binPath: '/usr/local/bin/zed' }]
  remoteEditors = [{ id: 'vim', name: 'Vim', isTerminal: true, binPath: '/usr/bin/vim' }]
  const runes = new SvelteRunes()
  try {
    const source = 'packages/workspace-ui/src'
    const harness = runes.module('editor-context', `
      export { hosts } from ${JSON.stringify(SvelteRunes.file(`${source}/contexts/hosts/hosts.svelte.ts`))}
      export const getWorkspaceContext = () => ({
        runFor: () => ({ location: { checkout: { serverId: 'remote' } } }),
        sessionFor: () => null,
        settings: { defaultEditor: 'zed', fallbackTerminal: 'ghostty' },
      })
      export const getSessionEnvironmentStore = () => ({
        environmentFor: () => ({ cwd: '/work', checkout: { worktreePath: '/worktree' } }),
      })
      export const codebasesStore = { membersOf: () => [] }
      export const requestInputFocus = () => {}
    `)
    const panel = `${source}/components/project-panel/lib`
    const { OpenInEditor } = await import(runes.source('open-in-editor', `${panel}/open-in-editor.svelte.ts`, {
      '@solus/contracts/chat': Bun.resolveSync('@solus/contracts/chat', fileActionsDirectory),
      '../../../contexts': harness,
      '../../../contexts/workspace/run-location': SvelteRunes.file(`${source}/contexts/workspace/run-location.ts`),
      '../../../lib/inputFocus': harness,
      '../../../lib/sessionUtils': SvelteRunes.file(`${source}/lib/sessionUtils.ts`),
      '../../../lib/toasts': SvelteRunes.file(`${source}/lib/toasts.ts`),
      '../../../lib/workspace-open': SvelteRunes.file(`${source}/lib/workspace-open.ts`),
      './git-repositories': SvelteRunes.file(`${panel}/git-repositories.ts`),
      './open-in': SvelteRunes.file(`${panel}/open-in.ts`),
    }))
    const editor = new OpenInEditor({ sourceId: 'tab', active: true })
    expect(editor.canOpen).toBe(true)
    expect(editor.canOpenTerminal).toBe(true)
    expect(editor.editors.map((item) => item.id)).toEqual(['zed', 'vim'])
    await editor.open('zed', [editor.workingFolder])
    expect(openExternal.mock.calls).toEqual([['zed://ssh/studio/worktree']])
    await editor.open('vim', [editor.workingFolder])
    expect(openWorkspaceTarget.mock.calls).toEqual([[{
      location: { kind: 'remote', installationId: 'remote', os: 'linux', fallbackSshTarget: { host: 'studio' } },
      action: { kind: 'editor', editorId: 'vim', filePaths: ['/worktree'], cwd: '/worktree' },
      fallbackTerminalId: 'ghostty',
    }]])
  } finally {
    runes.dispose()
  }
})

test('desktop Open and Reveal send only the authorized checkout bytes to the viewer', async () => {
  const fetchFile = spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('source code'))
  try {
    await openFileAction('open', target)
    await openFileAction('reveal', target)
    expect(assetCreateUrl.mock.calls).toEqual(Array.from({ length: 2 }, () =>
      [target.ctx, { path: '/work/src/app.ts', name: 'app.ts', download: true }]))
    expect(String(fetchFile.mock.calls[0]?.[0])).toBe('https://box.example/api/assets/file.signature')
    expect(fetchFile.mock.calls[0]?.[1]).toMatchObject({ redirect: 'error', credentials: 'omit', cache: 'no-store' })
    expect(showLocalFileCopy.mock.calls.map(([name, data, action]) => [name, new TextDecoder().decode(data), action]))
      .toEqual([['app.ts', 'source code', 'open'], ['app.ts', 'source code', 'reveal']])
    expect(openDesktopFile).not.toHaveBeenCalled()
    expect(openWorkspaceTarget).not.toHaveBeenCalled()
  } finally {
    fetchFile.mockRestore()
  }
})

test('denied, misrouted, and folder download requests never reach the native bridge', async () => {
  const fetchFile = spyOn(globalThis, 'fetch').mockImplementation(async () => new Response('source'))
  try {
    await openFileAction('open', { ...target, isFolder: true })
    expect(assetCreateUrl).not.toHaveBeenCalled()
    assetCreateUrl.mockRejectedValueOnce(new Error('File access refused'))
    await openFileAction('open', target)
    expect(progressError).toHaveBeenCalled()
    assetCreateUrl.mockResolvedValueOnce({ relativeUrl: 'https://other.example/api/assets/file.signature', expiresAt: 42 })
    await openFileAction('reveal', target)
    assetCreateUrl.mockImplementationOnce(async () => {
      origin = 'https://different-box.example'
      return { relativeUrl: '/api/assets/file.signature', expiresAt: 42 }
    })
    await openFileAction('reveal', target)
    expect(fetchFile).not.toHaveBeenCalled()
    expect(showLocalFileCopy).not.toHaveBeenCalled()
  } finally {
    fetchFile.mockRestore()
  }
})

test('without a saved SSH route, use the advertised target and recheck permission before opening', async () => {
  expect(fileOpenRoute('remote')).toMatchObject({ kind: 'ssh', target: advertisedTarget })
  permissions = ['host.files.read']
  await openFileAction({ editorId: 'cursor' }, target)
  await openFileAction('open', target)
  expect(openExternal).not.toHaveBeenCalled()
  expect(assetCreateUrl).not.toHaveBeenCalled()
  permissions = ['host.use', 'host.files.read']
  advertisedTarget = undefined
  expect(fileOpenRoute('remote')).toBeNull()
  isReady = false
  savedTarget = 'studio'
  expect(fileOpenRoute('remote')).toBeNull()
})

test('local Open and Reveal require native window permission', async () => {
  isLocal = true
  expect(fileOpenRoute('remote')).toBeNull()
  permissions.push('host.local.window')
  await openFileAction('open', target)
  await openFileAction('reveal', target)
  expect(openDesktopFile.mock.calls).toEqual([['/work/src/app.ts', 'open'], ['/work/src/app.ts', 'reveal']])
  expect(openExternal).not.toHaveBeenCalled()
})

test('desktop browsers can use the advertised SSH target and phone browsers keep their preview', async () => {
  platform = 'web'
  await openFileAction('open', target)
  await openFileAction('reveal', target)
  expect(assetCreateUrl).not.toHaveBeenCalled()
  await openFileAction({ editorId: 'vscode' }, target)
  expect(openExternal.mock.calls).toEqual([['vscode://vscode-remote/ssh-remote+dev%40box.tail.ts.net/work/src/app.ts:1:1']])
  const original = Object.getOwnPropertyDescriptor(navigator, 'userAgent')
  Object.defineProperty(navigator, 'userAgent', { value: 'iPhone', configurable: true })
  try {
    expect(fileOpenRoute('remote')).toBeNull()
  } finally {
    if (original) Object.defineProperty(navigator, 'userAgent', original)
    else Reflect.deleteProperty(navigator, 'userAgent')
  }
})

// WHY: an SSH link names one folder, so a remote codebase opened only its
// working folder. The desktop app runs the editor's command with all of them.
test('several remote folders go to the editor command on the desktop; one folder keeps the SSH link', async () => {
  const folders = ['/srv/solus', '/srv/solus-cloud']
  expect(await openWorkspaceEditor({ serverId: 'remote', editorId: 'cursor', filePaths: folders, isFolder: true })).toBe(true)
  expect(openWorkspaceTarget.mock.calls[0]?.[0]).toMatchObject({
    location: { kind: 'remote', installationId: 'remote' },
    action: { kind: 'editor', editorId: 'cursor', filePaths: folders },
  })
  expect(openExternal).not.toHaveBeenCalled()

  expect(await openWorkspaceEditor({ serverId: 'remote', editorId: 'cursor', filePaths: ['/srv/solus'], isFolder: true })).toBe(true)
  expect(openExternal.mock.calls).toEqual([['cursor://vscode-remote/ssh-remote+dev%40box.tail.ts.net/srv/solus?windowId=_blank']])

  // Without its command on this device, the editor opens by link: the working folder only.
  deviceEditors = [{ id: 'cursor', name: 'Cursor', isTerminal: false, binPath: null }]
  expect(await openWorkspaceEditor({ serverId: 'remote', editorId: 'cursor', filePaths: folders, isFolder: true })).toBe(true)
  expect(openExternal.mock.calls[1]).toEqual(['cursor://vscode-remote/ssh-remote+dev%40box.tail.ts.net/srv/solus?windowId=_blank'])
  expect(openWorkspaceTarget).toHaveBeenCalledTimes(1)
})
