import { Menu, shell, clipboard, type BrowserWindow } from 'electron'
import { selectedWebUrl } from '@solus/workspace-ui/components/conversation/lib/external-link'
import type { PasteGestures } from './wslg-clipboard-image'

function webUrl(url: string): string | null {
  const protocol = URL.parse(url)?.protocol
  return protocol === 'http:' || protocol === 'https:' ? url : null
}

/**
 * The page draws its own menus and prevents this event for them. What reaches here is what only the
 * platform can do: text editing with spelling, video frames, images, and text inside a sandboxed frame.
 */
export function attachContextMenu(
  win: BrowserWindow,
  pasteGestures?: Pick<PasteGestures, 'note'> | null,
): void {
  win.webContents.on('context-menu', (_event, params) => {
    const { editFlags } = params
    const groups: Electron.MenuItemConstructorOptions[][] = []

    const linkUrl = webUrl(params.linkURL)
    const isEditing = params.isEditable || editFlags.canPaste
    const browserUrl = linkUrl ?? (isEditing ? null : selectedWebUrl(params.selectionText))
    if (browserUrl) {
      const items: Electron.MenuItemConstructorOptions[] = [
        { label: 'Open in default browser', click: () => void shell.openExternal(browserUrl) },
      ]
      if (linkUrl) items.push({ label: 'Copy link', click: () => clipboard.writeText(linkUrl) })
      groups.push(items)
    }

    if (params.mediaType === 'video') {
      groups.push([{ label: 'Copy video frame', click: () => win.webContents.copyVideoFrameAt(params.x, params.y) }])
    }

    if (params.misspelledWord) {
      const suggestions = params.dictionarySuggestions.slice(0, 5)
      groups.push(suggestions.length > 0
        ? suggestions.map((label) => ({ label, click: () => win.webContents.replaceMisspelling(label) }))
        : [{ label: 'No suggestions', enabled: false }])
    }

    if (params.mediaType === 'image') {
      groups.push([{ label: 'Copy image', click: () => win.webContents.copyImageAt(params.x, params.y) }])
    }

    if (isEditing) {
      groups.push(
        [
          { label: 'Cut', role: 'cut', enabled: editFlags.canCut },
          { label: 'Copy', role: 'copy', enabled: editFlags.canCopy },
          pasteGestures
            ? { label: 'Paste', enabled: editFlags.canPaste, click: () => { pasteGestures.note(win.webContents); win.webContents.paste() } }
            : { label: 'Paste', role: 'paste', enabled: editFlags.canPaste },
        ],
        [{ label: 'Select all', role: 'selectAll', enabled: editFlags.canSelectAll }],
      )
    } else if (params.selectionText) {
      groups.push([{ label: 'Copy', role: 'copy', enabled: editFlags.canCopy }])
    }

    if (groups.length === 0) return
    Menu.buildFromTemplate(groups.flatMap((items, index) => index === 0 ? items : [{ type: 'separator' as const }, ...items]))
      .popup({ window: win })
  })
}
