import type { EditorId } from '@solus/contracts/types'
import type { FileOpenAction, FileOpenRoute } from '../../files/lib/file-open-actions'
import type { ContextMenuEntry } from './native-context-menu'

interface FileChipMenuInput {
  route: FileOpenRoute | null
  editors: readonly { id: EditorId; name: string }[]
  isFolder: boolean
  openDiff?: () => void
  canSave: boolean
  open: (action: FileOpenAction) => void
  save: () => void
  copyFile?: () => void
  copyPath: () => void
}

export function fileChipMenuEntries(input: FileChipMenuInput): ContextMenuEntry[] {
  const entries: ContextMenuEntry[] = []
  if (input.openDiff) entries.push({ label: 'Open diff', run: input.openDiff })
  const { route } = input
  if (route?.kind === 'local') {
    entries.push(
      { label: 'Open', run: () => input.open('open') },
      { label: 'Reveal in file manager', run: () => input.open('reveal') },
    )
  } else if (route?.kind === 'ssh' && route.canCopyFile && !input.isFolder) {
    entries.push(
      { label: 'Open local copy', run: () => input.open('open') },
      { label: 'Reveal local copy', run: () => input.open('reveal') },
    )
  }
  if (route && input.editors.length) {
    entries.push({
      label: 'Open with',
      submenu: input.editors.map((editor) => ({ label: editor.name, run: () => input.open({ editorId: editor.id }) })),
    })
  }
  if (input.canSave) entries.push({ label: 'Save file', run: input.save })
  if (input.copyFile) entries.push({ label: 'Copy file', run: input.copyFile })
  entries.push({ label: 'Copy path', run: input.copyPath })
  return entries
}
