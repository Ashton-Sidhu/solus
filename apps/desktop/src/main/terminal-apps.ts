import type { TerminalAppId } from '@solus/contracts/types'

export interface TerminalApp {
  id: TerminalAppId
  name: string
  macAppBundle?: string
  macOpenArgs?: (command: string) => string[]
  macAppleScript?: (command: string) => string
  linuxBin: string
  linuxArgs: (command: string) => string[]
}

const macShell = (command: string): string[] => ['/bin/zsh', '-c', command]
const linuxShell = (command: string): string[] => ['/bin/sh', '-c', command]

export const TERMINAL_APPS: TerminalApp[] = [
  {
    id: 'default-terminal',
    name: 'Default Terminal',
    macAppleScript: (command) => `tell application "Terminal"
  activate
  do script "${command.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"
end tell`,
    linuxBin: 'x-terminal-emulator',
    linuxArgs: (command) => ['-e', ...linuxShell(command)],
  },
  {
    id: 'ghostty',
    name: 'Ghostty',
    macAppBundle: 'Ghostty.app',
    macOpenArgs: (command) => ['-e', ...macShell(command)],
    linuxBin: 'ghostty',
    linuxArgs: (command) => ['-e', ...linuxShell(command)],
  },
  {
    id: 'iterm2',
    name: 'iTerm',
    macAppBundle: 'iTerm.app',
    macAppleScript: (command) => `tell application "iTerm"
  activate
  create window with default profile command "${command.replace(/\\/g, '\\\\').replace(/"/g, '\\"')}"
end tell`,
    linuxBin: 'iterm2',
    linuxArgs: (command) => ['-e', ...linuxShell(command)],
  },
  {
    id: 'wezterm',
    name: 'WezTerm',
    macAppBundle: 'WezTerm.app',
    macOpenArgs: (command) => ['start', '--', ...macShell(command)],
    linuxBin: 'wezterm',
    linuxArgs: (command) => ['start', '--', ...linuxShell(command)],
  },
  {
    id: 'kitty',
    name: 'kitty',
    macAppBundle: 'kitty.app',
    macOpenArgs: (command) => macShell(command),
    linuxBin: 'kitty',
    linuxArgs: (command) => linuxShell(command),
  },
  {
    id: 'alacritty',
    name: 'Alacritty',
    macAppBundle: 'Alacritty.app',
    macOpenArgs: (command) => ['-e', ...macShell(command)],
    linuxBin: 'alacritty',
    linuxArgs: (command) => ['-e', ...linuxShell(command)],
  },
]

export function terminalApp(id: TerminalAppId): TerminalApp | undefined {
  return TERMINAL_APPS.find((app) => app.id === id)
}
