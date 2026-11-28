import type { FilePreviewRequest, FilePreviewResult } from '@solus/contracts/types'
import { FileReadingPositions } from '@solus/client-core/file-reading-positions'

const offsets = new FileReadingPositions<{ top: number; left: number }>()

export const textPagePositions = new FileReadingPositions<{ index: number; revision: string }>()

export async function readPositionedFile(
  read: (page: NonNullable<FilePreviewRequest['textPage']>) => Promise<FilePreviewResult>,
  scope: string,
  key: string,
  line: number | undefined,
): Promise<FilePreviewResult> {
  const previous = line === undefined ? textPagePositions.get(key) : undefined
  if (previous?.index) {
    const result = await read(previous)
    if (result.ok) return result
  }
  const initial = await read({ index: 0, ...(line !== undefined && { line }) })
  if (line !== undefined || !initial.ok || initial.kind !== 'text' || !initial.page) return initial
  const matched = textPagePositions.get(JSON.stringify([scope, initial.displayPath]))
  if (!matched?.index || matched === previous || matched.revision !== initial.page.revision) return initial
  const restored = await read(matched)
  return restored.ok ? restored : initial
}

/** Restore once the scroll area has content and is visible. A line citation takes precedence. */
export function rememberReadingPosition(element: HTMLElement, key: string, hasLine = false) {
  const previous = hasLine ? undefined : offsets.get(key)
  let restored = previous === undefined
  const restore = () => {
    if (restored || !previous || !element.clientHeight || (previous.top > 0 && element.scrollHeight <= element.clientHeight)) return
    element.scrollTo(previous.left, previous.top)
    restored = true
  }
  const save = () => {
    if (restored && element.clientHeight) {
      offsets.set(key, { top: element.scrollTop, left: element.scrollLeft })
    }
  }
  element.addEventListener('scroll', save, { passive: true })
  return {
    restore,
    destroy() {
      save()
      element.removeEventListener('scroll', save)
    },
  }
}


/** The rendered Markdown editor lays out after its containing surface mounts. */
export function rememberMarkdownPosition(wrapper: HTMLElement, key: string | undefined) {
  const editor = wrapper.querySelector<HTMLElement>('.markdown-file-document-editor')
  if (!key || !editor) return
  const position = rememberReadingPosition(editor, JSON.stringify([key, 'rendered']))
  const observer = new ResizeObserver(position.restore)
  observer.observe(editor)
  if (editor.firstElementChild) observer.observe(editor.firstElementChild)
  return {
    destroy() {
      observer.disconnect()
      position.destroy()
    },
  }
}
