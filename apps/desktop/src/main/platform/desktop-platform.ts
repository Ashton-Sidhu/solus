import type { App, BrowserWindow, BrowserWindowConstructorOptions, NativeImage } from 'electron'
import type { DetectedEditor, DetectedTerminal, ResolvedTerminal, TerminalAppId, TerminalLaunchRequest } from '@solus/contracts/types'
import type { KeyPlatform } from '@solus/workspace-ui/lib/keybindings/key-platform'
import type { EditorApp } from '@solus/desktop-main/editor-apps'
import type { AppLaunchers, SolusInstall } from '@solus/desktop-main/app-shortcuts/launchers'
import { darwinPlatform } from './darwin'
import { linuxPlatform } from './linux'
import { win32Platform } from './win32'

export interface DesktopPlatform {
  id: 'darwin' | 'linux' | 'win32'
  keys: KeyPlatform

  prepare(app: App): void
  ready(app: App): void
  singleInstance: boolean
  quitsWhenWindowsClose: boolean
  windowOptions: Partial<BrowserWindowConstructorOptions>
  opensApplicationMenuWithAlt: boolean

  bringToFront(app: App, window: BrowserWindow): void
  hideApp(app: App): void
  holdsHiddenUntilTrayShow: boolean

  trayIcon(appPath: string): NativeImage
  trayShowsOnClick: boolean
  setActivityBadge(app: App, window: BrowserWindow | null, count: number, description?: string): void
  appBadgesOnOwnWindow: boolean
  setOpenAtLogin(app: App, isOn: boolean, install: LoginItemInstall): Promise<'done' | 'requires-approval'>

  terminal: TerminalIntegration
  editors: EditorIntegration
  appLaunchers(install: SolusInstall): AppLaunchers
  registerLinkScheme(app: App, install: SolusInstall): Promise<void>
  captureScreen(path: string, signal?: AbortSignal): Promise<boolean>
}

export interface TerminalIntegration {
  resolve(fallbackTerminalId: TerminalAppId): Promise<ResolvedTerminal>
  launch(request: TerminalLaunchRequest): Promise<boolean>
  detect(cliPath: string): Promise<DetectedTerminal[]>
  shellCommand(env: NodeJS.ProcessEnv): string
  hidesAppAfterLaunch: boolean
}

export interface EditorIntegration {
  detect(app: EditorApp, cliPath: string): DetectedEditor | null
  open(app: EditorApp, filePaths: string[], cliPath: string): Promise<boolean>
}

export interface LoginItemInstall extends Pick<SolusInstall, 'isPackaged' | 'executablePath' | 'launchArguments' | 'homeDirectory' | 'env'> {
  loginArgument: string
}

export function desktopPlatformFor(platform: string): DesktopPlatform {
  if (platform === 'darwin') return darwinPlatform
  if (platform === 'win32') return win32Platform
  return linuxPlatform
}

export const desktopPlatform = desktopPlatformFor(process.platform)
