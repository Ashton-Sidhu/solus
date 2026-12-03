import { expect, mock, spyOn, test } from 'bun:test'
import { homedir, tmpdir } from 'os'
import type { DetectedEditor, DetectedTerminal, OpenWorkspaceTargetRequest } from '@solus/contracts/types'
import { EDITOR_APPS } from '../../apps/desktop/src/main/editor-apps'
import { DatabaseSync } from './helpers/bun-sqlite'

interface DetectedTools { editors: DetectedEditor[]; terminals: DetectedTerminal[] }

// Each platform's detection is its adapter's (apps/desktop/src/main/platform);
// these give it a fake PATH and fake app bundles, so macOS and Linux are both
// checked on any machine.
let finishPath!: (path: string) => void
const bootPath = new Promise<string>((resolve) => { finishPath = resolve })
const probes: Array<{ bin: string; path: string }> = []
let bundles: string[] = []

mock.module('electron', () => ({
  app: { isPackaged: false, getPath: () => tmpdir(), once() {} },
  dialog: {},
  shell: {},
  utilityProcess: { fork: () => ({ on() {}, postMessage() {}, kill() {} }) },
  Menu: {},
  desktopCapturer: {},
  nativeImage: {},
  screen: {},
  powerSaveBlocker: {},
}))
mock.module('node:sqlite', () => ({ DatabaseSync }))
const cliEnv = await import('@solus/server/cli-env')
mock.module('@solus/server/cli-env', () => ({
  ...cliEnv,
  warmCliPath: () => bootPath,
  findOnPath: (bin: string, path: string) => {
    probes.push({ bin, path })
    return bin === 'code' || bin === 'nvim' || bin === 'ghostty' ? `/login/bin/${bin}` : null
  },
}))
mock.module('@solus/desktop-main/mac-apps', () => ({
  findAppBundle: (name: string) => (bundles.includes(name) ? `/Applications/${name}` : null),
}))
const { linuxTerminalApps } = await import('@solus/desktop-main/platform/linux-terminal')
mock.module('@solus/desktop-main/platform/linux-terminal', () => ({
  // Some terminal can fill the default role on this Linux machine.
  linuxTerminalApps: { ...linuxTerminalApps, available: async () => ({ id: 'ghostty' }) },
}))

const { detectTerminalEditors } = await import('@solus/server/platform/terminal-editors')
const { desktopPlatformFor } = await import('@solus/desktop-main/platform/desktop-platform')
const { registerFileHandlers } = await import('@solus/desktop-main/server/handlers/file-handlers')

async function detected(platform: 'darwin' | 'linux', path: string): Promise<DetectedTools> {
  const adapter = desktopPlatformFor(platform)
  return {
    editors: EDITOR_APPS.map((app) => adapter.editors.detect(app, path)).filter((editor): editor is DetectedEditor => !!editor),
    terminals: await adapter.terminal.detect(path),
  }
}

test('cold editor detection waits for the async boot PATH rather than probing the login shell again', async () => {
  // WHY: a probe before the boot PATH resolves would start a second, blocking login-shell probe.
  let detect!: () => Promise<DetectedTools>
  const server = { register(method: string, handler: () => Promise<DetectedTools>) { if (method === 'detectEditors') detect = handler } }
  // SAFETY: the stub implements the one `register` method these handlers call.
  registerFileHandlers(server as unknown as Parameters<typeof registerFileHandlers>[0], {} as Parameters<typeof registerFileHandlers>[1])
  const pending = detect()
  await Promise.resolve()
  expect(probes).toEqual([])
  finishPath('/login/bin:/usr/bin')
  await pending
  expect(probes.length).toBeGreaterThan(0)
  expect(probes.every((probe) => probe.path === '/login/bin:/usr/bin')).toBe(true)
})

test('headless terminal editor detection reports only CLI editors installed on PATH', () => {
  const editors = detectTerminalEditors('/login/bin:/usr/bin')
  expect(editors).toEqual([{ id: 'nvim', name: 'Neovim', isTerminal: true, binPath: '/login/bin/nvim' }])
})

test('macOS counts an installed app bundle as an editor even without its shell command', async () => {
  bundles = ['PyCharm.app', 'Ghostty.app']
  const tools = await detected('darwin', '/login/bin:/usr/bin')
  expect(tools.editors.map((editor) => editor.id)).toEqual(['vscode', 'pycharm', 'nvim'])
  expect(tools.editors.find((editor) => editor.id === 'pycharm')?.binPath).toBeNull()
  expect(tools.terminals.map((terminal) => terminal.id)).toEqual(['default-terminal', 'ghostty'])
})

test('Linux detection keeps terminal editors, installed terminal commands, and the default terminal', async () => {
  bundles = []
  const tools = await detected('linux', '/login/bin:/usr/bin')
  expect(tools.editors.map((editor) => editor.id)).toEqual(['vscode', 'nvim'])
  expect(tools.terminals.map((terminal) => terminal.id)).toEqual(['default-terminal', 'ghostty'])
})

test('openWorkspaceTarget launches local editors and resolves home paths', async () => {
  const { desktopPlatform } = await import('@solus/desktop-main/platform/desktop-platform')
  const open = spyOn(desktopPlatform.editors, 'open').mockResolvedValue(true)
  let launch!: (request: OpenWorkspaceTargetRequest) => Promise<boolean>
  const server = { register(method: string, handler: (args: unknown[]) => Promise<boolean>) {
    if (method === 'openWorkspaceTarget') launch = (request) => handler([request])
  } }
  try {
    registerFileHandlers(server as unknown as Parameters<typeof registerFileHandlers>[0], { hideAppWindow: () => {} } as Parameters<typeof registerFileHandlers>[1])
    expect(await launch({
      location: { kind: 'local' },
      action: { kind: 'editor', editorId: 'zed', filePaths: ['/project/worktree'], cwd: '/project/worktree' },
    })).toBe(true)
    expect(open.mock.calls[0]?.[0].id).toBe('zed')
    expect(open.mock.calls[0]?.[1]).toEqual(['/project/worktree'])
    expect(await launch({
      location: { kind: 'local' },
      action: { kind: 'editor', editorId: 'zed', filePaths: ['~'], cwd: '~' },
    })).toBe(true)
    expect(open.mock.calls[1]?.[1]).toEqual([homedir()])
  } finally {
    open.mockRestore()
  }
})

test('openWorkspaceTarget launches remote terminal, agent session, and terminal editor over SSH with saved port and key', async () => {
  const { desktopPlatform } = await import('@solus/desktop-main/platform/desktop-platform')
  const terminalLaunch = spyOn(desktopPlatform.terminal, 'launch').mockResolvedValue(true)
  const hideAppWindow = mock(() => {})
  let launch!: (request: OpenWorkspaceTargetRequest) => Promise<boolean>
  const server = { register(method: string, handler: (args: unknown[]) => Promise<boolean>) {
    if (method === 'openWorkspaceTarget') launch = (request) => handler([request])
  } }
  const forwardedHosts = {
    record: (id: string) => id === 'remote-box'
      ? {
          target: { destination: 'dev@box.example', port: 2222, identityFile: '~/.ssh/box.pem' },
          authSecret: undefined,
          os: 'linux' as const,
          startedBySolus: true,
          label: 'Box',
        }
      : id === 'win-box'
        ? {
            target: { destination: 'win@box.example' },
            authSecret: undefined,
            os: 'windows' as const,
            startedBySolus: true,
            label: 'WinBox',
          }
        : null,
  }
  try {
    registerFileHandlers(
      server as unknown as Parameters<typeof registerFileHandlers>[0],
      { hideAppWindow, forwardedHosts } as unknown as Parameters<typeof registerFileHandlers>[1],
    )

    expect(await launch({
      location: { kind: 'remote', installationId: 'remote-box' },
      action: { kind: 'terminal', cwd: '/srv/project', sessionId: 's1' },
      fallbackTerminalId: 'ghostty',
    })).toBe(true)
    const shellCall = terminalLaunch.mock.calls[0]?.[0]
    expect(shellCall?.fallbackTerminalId).toBe('ghostty')
    expect(shellCall?.sessionId).toBe('s1')
    expect(shellCall?.command).toContain('ssh')
    expect(shellCall?.command).toContain('-p')
    expect(shellCall?.command).toContain('2222')
    expect(shellCall?.command).toContain('-i')
    expect(shellCall?.command).toContain('box.pem')
    expect(shellCall?.command).toContain('dev@box.example')
    expect(shellCall?.command).toContain('/srv/project')

    expect(await launch({
      location: { kind: 'remote', installationId: 'remote-box' },
      action: { kind: 'agent-session', cwd: '/srv/project', agentId: 'codex', agentSessionId: 'thread-42', sessionId: 's1' },
    })).toBe(true)
    const agentCall = terminalLaunch.mock.calls[1]?.[0]
    expect(agentCall?.command).toContain('codex')
    expect(agentCall?.command).toContain('resume')
    expect(agentCall?.command).toContain('thread-42')

    expect(await launch({
      location: { kind: 'remote', installationId: 'remote-box' },
      action: { kind: 'editor', editorId: 'nvim', filePaths: ['/srv/project/src/main.ts'], cwd: '/srv/project' },
    })).toBe(true)
    const editorCall = terminalLaunch.mock.calls[2]?.[0]
    expect(editorCall?.command).toContain('nvim')
    expect(editorCall?.command).toContain('/srv/project/src/main.ts')

    // Remote Windows SSH hosts launch interactive PowerShell via -EncodedCommand.
    expect(await launch({
      location: { kind: 'remote', installationId: 'win-box' },
      action: { kind: 'terminal', cwd: 'C:\\work' },
    })).toBe(true)
    const winShellCommand = terminalLaunch.mock.calls[3]?.[0]?.command ?? ''
    expect(winShellCommand).toContain('win@box.example')
    expect(winShellCommand).toContain('powershell -NoLogo -NoExit -EncodedCommand ')
    const winShellEncoded = /-EncodedCommand ([A-Za-z0-9+/=]+)/.exec(winShellCommand)?.[1]
    expect(Buffer.from(winShellEncoded!, 'base64').toString('utf16le')).toBe("Set-Location -LiteralPath 'C:\\work'")

    expect(await launch({
      location: { kind: 'remote', installationId: 'win-box' },
      action: { kind: 'editor', editorId: 'nvim', filePaths: ['C:\\work\\src\\main.ts'] },
    })).toBe(true)
    const winEditorCommand = terminalLaunch.mock.calls[4]?.[0]?.command ?? ''
    const winEditorEncoded = /-EncodedCommand ([A-Za-z0-9+/=]+)/.exec(winEditorCommand)?.[1]
    expect(Buffer.from(winEditorEncoded!, 'base64').toString('utf16le'))
      .toBe("Set-Location -LiteralPath 'C:\\work\\src'; if ($?) { & 'nvim' 'C:\\work\\src\\main.ts' }")

    // Mismatched POSIX paths on a Windows host are rejected.
    expect(await launch({
      location: { kind: 'remote', installationId: 'win-box' },
      action: { kind: 'terminal', cwd: '/srv/work' },
    })).toBe(false)

    // Fallback SSH target works when no forward record exists.
    expect(await launch({
      location: { kind: 'remote', installationId: 'tailscale-box', fallbackSshTarget: { host: 'box.tail.ts.net', user: 'alice' } },
      action: { kind: 'agent-session', cwd: '/home/alice/repo', agentId: 'claude-code', agentSessionId: 'sess-7' },
    })).toBe(true)
    const fallbackCall = terminalLaunch.mock.calls[5]?.[0]
    expect(fallbackCall?.command).toContain('alice@box.tail.ts.net')
    expect(fallbackCall?.command).toContain('claude')
    expect(fallbackCall?.command).toContain('--resume')
    expect(fallbackCall?.command).toContain('sess-7')
  } finally {
    terminalLaunch.mockRestore()
  }
})

// WHY: a link names one folder, so a codebase on a remote host opened only its
// working folder. The editor's own command takes every folder in one window.
test('openWorkspaceTarget opens every folder of a remote codebase in a GUI editor with one command', async () => {
  const { desktopPlatform } = await import('@solus/desktop-main/platform/desktop-platform')
  const open = spyOn(desktopPlatform.editors, 'open').mockResolvedValue(true)
  let launch!: (request: OpenWorkspaceTargetRequest) => Promise<boolean>
  const server = { register(method: string, handler: (args: unknown[]) => Promise<boolean>) {
    if (method === 'openWorkspaceTarget') launch = (request) => handler([request])
  } }
  const forwardedHosts = {
    record: (id: string) => id === 'remote-box'
      ? { target: { destination: 'dev@box.example', port: 2222 }, authSecret: undefined, os: 'linux' as const, startedBySolus: true, label: 'Box' }
      : null,
  }
  try {
    registerFileHandlers(
      server as unknown as Parameters<typeof registerFileHandlers>[0],
      { hideAppWindow: () => {}, forwardedHosts } as unknown as Parameters<typeof registerFileHandlers>[1],
    )

    expect(await launch({
      location: { kind: 'remote', installationId: 'remote-box' },
      action: { kind: 'editor', editorId: 'zed', filePaths: ['/srv/solus', '/srv/solus cloud'] },
    })).toBe(true)
    expect(open.mock.calls[0]?.[0].id).toBe('zed')
    expect(open.mock.calls[0]?.[1]).toEqual(['ssh://dev@box.example:2222/srv/solus', 'ssh://dev@box.example:2222/srv/solus%20cloud'])

    // A folder named like a file (`site.io`) ends with `/`, so VS Code opens it as a folder.
    expect(await launch({
      location: { kind: 'remote', installationId: 'win-box', os: 'windows', fallbackSshTarget: { host: 'winbox', user: 'ashto' } },
      action: { kind: 'editor', editorId: 'vscode', filePaths: ['C:\\code\\solus', 'C:\\code\\site.io'] },
    })).toBe(true)
    expect(open.mock.calls[1]?.[1]).toEqual(['--remote', 'ssh-remote+ashto@winbox', '/C:/code/solus/', '/C:/code/site.io/'])

    expect(await launch({
      location: { kind: 'remote', installationId: 'win-box', os: 'windows', fallbackSshTarget: { host: 'winbox', user: 'ashto' } },
      action: { kind: 'editor', editorId: 'zed', filePaths: ['C:\\code\\solus', 'C:\\code\\solus-cloud'] },
    })).toBe(true)
    expect(open.mock.calls[2]?.[1]).toEqual(['ssh://ashto@winbox/C:/code/solus', 'ssh://ashto@winbox/C:/code/solus-cloud'])

    // An editor with no SSH form never runs against a remote path.
    expect(await launch({
      location: { kind: 'remote', installationId: 'remote-box' },
      action: { kind: 'editor', editorId: 'sublime', filePaths: ['/srv/solus', '/srv/solus-cloud'] },
    })).toBe(false)
    expect(open.mock.calls).toHaveLength(3)
  } finally {
    open.mockRestore()
  }
})
