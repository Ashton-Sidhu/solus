import { hostPathBaseName, isInsideHostPath } from '@solus/contracts/host-path'
import type { DetectedEditor, EditorId } from '@solus/contracts/types'

export type OpenInTarget = EditorId | 'terminal'

export function openInTarget(
  defaultEditor: EditorId | null,
  editors: readonly DetectedEditor[],
  canOpenTerminal = true,
): OpenInTarget {
  return editors.find((editor) => editor.id === defaultEditor)?.id ?? (canOpenTerminal ? 'terminal' : (editors[0]?.id ?? 'terminal'))
}

const MANY_FOLDER_EDITOR_IDS = ['vscode', 'cursor', 'zed', 'sublime'] as const satisfies readonly EditorId[]

export interface EditorFolders {
  paths: string[]
  leftOut: number
}

export function editorFolders(input: {
  workingFolder: string
  otherFolders: readonly string[]
  editorId: EditorId
  opensByLink: boolean
}): EditorFolders {
  const paths = [input.workingFolder]
  for (const path of input.otherFolders) {
    if (!paths.some((each) => isInsideHostPath(each, path))) paths.push(path)
  }
  const opensMany = !input.opensByLink && MANY_FOLDER_EDITOR_IDS.some((id) => id === input.editorId)
  return opensMany ? { paths, leftOut: 0 } : { paths: [input.workingFolder], leftOut: paths.length - 1 }
}

export function editorFoldersTooltip(folders: EditorFolders, input: { editorName: string; opensByLink: boolean }): string | undefined {
  const names = folders.paths.map(hostPathBaseName)
  if (folders.leftOut > 0) {
    const reason = input.opensByLink ? 'a link to a different host opens one folder' : `${input.editorName} opens one folder in a window`
    return `Opens ${names[0]} only: ${reason}. The folders menu opens the others.`
  }
  return names.length > 1 ? `Opens ${names.join(', ')}` : undefined
}
