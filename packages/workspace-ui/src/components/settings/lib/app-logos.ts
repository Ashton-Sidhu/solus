import type { EditorId, TerminalAppId } from '@solus/contracts/types'

export const APP_LOGOS = new Map<EditorId | TerminalAppId, string>([
  ['vscode', 'logos:visual-studio-code'],
  ['cursor', 'simple-icons:cursor'],
  ['sublime', 'logos:sublimetext-icon'],
  ['intellij', 'logos:intellij-idea'],
  ['pycharm', 'logos:pycharm'],
  ['webstorm', 'logos:webstorm'],
  ['goland', 'logos:goland'],
  ['phpstorm', 'logos:phpstorm'],
  ['rubymine', 'logos:rubymine'],
  ['vim', 'logos:vim'],
])

const LOGOS_BY_APP_NAME = new Map<string, string>([
  ['Warp', 'simple-icons:warp'],
  ['Hyper', 'logos:hyper'],
])

export function appLogoFor(
  id: EditorId | TerminalAppId | null,
  appName?: string,
): string | undefined {
  return (id ? APP_LOGOS.get(id) : undefined) ?? (appName ? LOGOS_BY_APP_NAME.get(appName) : undefined)
}

export const APP_LOGO_NAMES: string[] = [...APP_LOGOS.values(), ...LOGOS_BY_APP_NAME.values()]
