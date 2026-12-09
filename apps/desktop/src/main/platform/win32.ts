import { spawn } from 'child_process'
import { randomUUID } from 'node:crypto'
import { writeFile } from 'fs/promises'
import { join } from 'path'
import { desktopCapturer, Menu, nativeImage, screen, shell } from 'electron'
import { WINDOWS_KEYS } from '@solus/workspace-ui/lib/keybindings/key-platform'
import { findOnPath, hostCliEnv, warmCliPath } from '@solus/server/cli-env'
import { createLogger } from '@solus/server/logger'
import { resolveHomePath } from '@solus/server/platform/paths'
import type { EditorApp } from '@solus/desktop-main/editor-apps'
import type { DesktopPlatform } from './desktop-platform'
import { BADGE_PIXELS, badgeBitmap, badgeLabel } from './win32-badge'
import { windowsEditorProgram, windowsInstallRoots } from './win32-editors'
import { windowsTerminalLaunch, type WindowsTerminalPrograms } from './win32-terminal'
import { windowsAppLaunchers } from './win32-app-launchers'

const log = createLogger('main', 'platform-win32')
const LINK_SCHEME = 'solus'

const TRAY_SCALES = [1, 1.25, 1.5, 2]

export const win32Platform: DesktopPlatform = {
  id: 'win32',
  keys: WINDOWS_KEYS,

  prepare(app) {
    app.setAppUserModelId('com.solus.app')
  },
  ready() {
    Menu.setApplicationMenu(null)
  },
  singleInstance: true,
  quitsWhenWindowsClose: true,
  windowOptions: {},
  opensApplicationMenuWithAlt: true,

  bringToFront(app, window) {
    app.focus()
    window.moveTop()
  },
  hideApp() {},
  holdsHiddenUntilTrayShow: false,

  trayIcon(appPath) {
    const source = nativeImage.createFromPath(join(appPath, 'resources/icon.png'))
    const icon = nativeImage.createEmpty()
    for (const scaleFactor of TRAY_SCALES) {
      const size = Math.round(16 * scaleFactor)
      icon.addRepresentation({ scaleFactor, buffer: source.resize({ width: size, height: size, quality: 'best' }).toPNG() })
    }
    return icon
  },
  trayShowsOnClick: true,
  setActivityBadge(_app, window, count, description) {
    if (!window) return
    if (count === 0) {
      window.setOverlayIcon(null, '')
      return
    }
    const icon = nativeImage.createFromBitmap(badgeBitmap(badgeLabel(count)), { width: BADGE_PIXELS, height: BADGE_PIXELS, scaleFactor: 2 })
    window.setOverlayIcon(icon, description ?? `${count} sessions need attention`)
  },
  appBadgesOnOwnWindow: true,
  async setOpenAtLogin(app, isOn, install) {
    app.setLoginItemSettings({ openAtLogin: isOn, path: install.executablePath, args: [...install.launchArguments, install.loginArgument] })
    return 'done'
  },

  terminal: {
    async resolve() {
      const { name } = windowsTerminalLaunch(await windowsTerminalPrograms(), '', undefined)
      return { id: 'default-terminal', name, source: 'fallback' }
    },
    async launch(request) {
      log.info('terminal_launch', { fallbackTerminalId: request.fallbackTerminalId, command: request.command })
      const cwd = request.cwd ? resolveHomePath(request.cwd) : undefined
      const quote = (value: string) => `'${value.replace(/'/g, "''")}'`
      const command = `$env:SOLUS_TERMINAL_ID=${quote(randomUUID())}; $env:SOLUS_SESSION_ID=${quote(request.sessionId ?? '')}; $env:SOLUS_TERMINAL_CWD=${quote(cwd ?? '')}; ${request.command}`
      const launch = windowsTerminalLaunch(await windowsTerminalPrograms(), command, cwd)
      return startDetached(launch.file, launch.args, cwd, launch.name)
    },
    async detect() {
      const { name } = await win32Platform.terminal.resolve('default-terminal')
      return [{ id: 'default-terminal', name }]
    },
    shellCommand: () => '',
    hidesAppAfterLaunch: false,
  },

  editors: {
    detect(app, cliPath) {
      const binPath = app.isTerminal ? findOnPath(app.bin, cliPath) : editorProgram(app, cliPath)
      return binPath ? { id: app.id, name: app.name, isTerminal: app.isTerminal, binPath } : null
    },
    open(app, filePaths, cliPath) {
      const program = editorProgram(app, cliPath)
      if (!program) { log.warn('editor_not_installed', { editorId: app.id }); return Promise.resolve(false) }
      return startDetached(program, [...(app.args ?? []), ...filePaths], undefined, app.name)
    },
  },

  appLaunchers: (install) => windowsAppLaunchers(install, shell),
  async registerLinkScheme(app, install) {
    if (!install.isPackaged) return
    if (!app.setAsDefaultProtocolClient(LINK_SCHEME)) log.warn('link_scheme_register_failed', { scheme: LINK_SCHEME })
  },

  async captureScreen(path) {
    const display = screen.getDisplayNearestPoint(screen.getCursorScreenPoint())
    const thumbnailSize = {
      width: Math.round(display.size.width * display.scaleFactor),
      height: Math.round(display.size.height * display.scaleFactor),
    }
    const sources = await desktopCapturer.getSources({ types: ['screen'], thumbnailSize })
    const source = sources.find((candidate) => candidate.display_id === String(display.id)) ?? sources[0]
    if (!source || source.thumbnail.isEmpty()) throw new Error('Windows returned no image of the display.')
    await writeFile(path, source.thumbnail.toPNG(), { mode: 0o600 })
    return true
  },
}

async function windowsTerminalPrograms(): Promise<WindowsTerminalPrograms> {
  const path = await warmCliPath()
  return {
    windowsTerminal: findOnPath('wt.exe', path),
    powershell: findOnPath('pwsh.exe', path) ?? findOnPath('powershell.exe', path) ?? 'powershell.exe',
  }
}

function editorProgram(app: EditorApp, cliPath: string): string | null {
  const installed = windowsEditorProgram(app, windowsInstallRoots(process.env))
  if (installed) return installed
  const onPath = findOnPath(app.bin, cliPath)
  return onPath && /\.exe$/i.test(onPath) ? onPath : null
}

function startDetached(file: string, args: string[], cwd: string | undefined, name: string): Promise<boolean> {
  return new Promise<boolean>((resolve) => {
    const child = spawn(file, args, { cwd, detached: true, stdio: 'ignore', env: hostCliEnv() })
    child.once('error', (error) => {
      log.error('windows_program_start_failed', { program: name, error: error.message })
      resolve(false)
    })
    child.once('spawn', () => { child.unref(); resolve(true) })
  })
}
