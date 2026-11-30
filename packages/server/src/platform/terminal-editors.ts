import type { DetectedEditor, EditorId } from '@solus/contracts/types'
import { findOnPath } from '../cli-env'

export interface TerminalEditorApp {
  id: EditorId
  name: string
  bin: string
  args?: readonly string[]
}

/** Terminal editors run on the host that holds the files, locally or over SSH. */
export const TERMINAL_EDITOR_APPS: readonly TerminalEditorApp[] = [
  { id: 'vim', name: 'Vim', bin: 'vim' },
  { id: 'nvim', name: 'Neovim', bin: 'nvim' },
  { id: 'helix', name: 'Helix', bin: 'hx' },
  // Without -nw a GUI build detaches into its own window and the tmux pane exits immediately.
  { id: 'emacs', name: 'Emacs', bin: 'emacs', args: ['-nw'] },
]

export function terminalEditorApp(id: EditorId): TerminalEditorApp | undefined {
  return TERMINAL_EDITOR_APPS.find((app) => app.id === id)
}

export function detectTerminalEditors(cliPath: string): DetectedEditor[] {
  return TERMINAL_EDITOR_APPS.flatMap((app) => {
    const binPath = findOnPath(app.bin, cliPath)
    return binPath ? [{ id: app.id, name: app.name, isTerminal: true, binPath }] : []
  })
}
