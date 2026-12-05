import type { EditorId } from '@solus/contracts/types'
import { TERMINAL_EDITOR_APPS } from '@solus/server/platform/terminal-editors'

export interface EditorApp {
  id: EditorId
  name: string
  bin: string
  isTerminal: boolean
  args?: string[]
  macAppBundle?: string
  windowsProgram?: string
  isJetBrains?: boolean
}

function jetbrains(id: EditorId, name: string, bin: string): EditorApp {
  return { id, name, bin, isTerminal: false, macAppBundle: `${name}.app`, isJetBrains: true }
}

export const EDITOR_APPS: EditorApp[] = [
  { id: 'vscode', name: 'VS Code', bin: 'code', isTerminal: false, macAppBundle: 'Visual Studio Code.app', windowsProgram: 'Microsoft VS Code\\Code.exe' },
  { id: 'cursor', name: 'Cursor', bin: 'cursor', isTerminal: false, macAppBundle: 'Cursor.app', windowsProgram: 'cursor\\Cursor.exe' },
  { id: 'zed', name: 'Zed', bin: 'zed', isTerminal: false, macAppBundle: 'Zed.app', windowsProgram: 'Zed\\Zed.exe' },
  { id: 'sublime', name: 'Sublime Text', bin: 'subl', isTerminal: false, macAppBundle: 'Sublime Text.app', windowsProgram: 'Sublime Text\\subl.exe' },

  jetbrains('intellij', 'IntelliJ IDEA', 'idea'),
  jetbrains('pycharm', 'PyCharm', 'pycharm'),
  jetbrains('webstorm', 'WebStorm', 'webstorm'),
  jetbrains('goland', 'GoLand', 'goland'),
  jetbrains('datagrip', 'DataGrip', 'datagrip'),
  jetbrains('dataspell', 'DataSpell', 'dataspell'),
  jetbrains('phpstorm', 'PhpStorm', 'phpstorm'),
  jetbrains('rubymine', 'RubyMine', 'rubymine'),

  ...TERMINAL_EDITOR_APPS.map((app): EditorApp => {
    const entry: EditorApp = { id: app.id, name: app.name, bin: app.bin, isTerminal: true }
    if (app.args) entry.args = [...app.args]
    return entry
  }),
]

export function editorApp(id: EditorId): EditorApp | undefined {
  return EDITOR_APPS.find((app) => app.id === id)
}
