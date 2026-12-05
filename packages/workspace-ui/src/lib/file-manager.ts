import type { FileManagerKind } from '@solus/contracts/types'

export function fileManagerNameFor(kind: FileManagerKind): string {
  if (kind === 'finder') return 'Finder'
  if (kind === 'file-explorer') return 'File Explorer'
  return 'Files'
}
