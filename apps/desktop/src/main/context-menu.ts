import { Menu, nativeImage, shell, clipboard, type BrowserWindow, type WebContents } from 'electron'
import { z } from 'zod'
import type { NativeContextMenuItem } from '@solus/contracts/host-api'
import { conversationLinkAction, defaultBrowserUrl } from './conversation-link-action'
import type { PasteGestures } from './wslg-clipboard-image'

function createTemplateMenuIcon(svg: string): Electron.NativeImage {
  const icon = nativeImage.createFromDataURL(
    `data:image/svg+xml;base64,${Buffer.from(svg).toString('base64')}`
  )
  icon.setTemplateImage(true)
  return icon
}


const citeIcon = createTemplateMenuIcon(
  '<svg xmlns="http://www.w3.org/2000/svg" width="16" height="16" viewBox="0 0 256 256"><path fill="#000" d="M116,72v88a48.05,48.05,0,0,1-48,48H64a8,8,0,0,1,0-16H68a32,32,0,0,0,32-32v-8H48a16,16,0,0,1-16-16V72A16,16,0,0,1,48,56h52A16,16,0,0,1,116,72Zm96-16H160a16,16,0,0,0-16,16v64a16,16,0,0,0,16,16h52v8a32,32,0,0,1-32,32h-4a8,8,0,0,0,0,16h4a48.05,48.05,0,0,0,48-48V72A16,16,0,0,0,212,56Z"/></svg>'
)

function isSafeExternalUrl(url: string): boolean {
  if (!url) return false
  try {
    const { protocol } = new URL(url)
    return protocol === 'http:' || protocol === 'https:'
  } catch {
    return false
  }
}

const contextMenuLabel = z.string().min(1).max(200)

export const contextMenuItemsSchema = z.array(z.object({
  id: z.string().min(1).max(100),
  label: contextMenuLabel,
  submenu: z.array(z.object({ id: z.string().min(1).max(100), label: contextMenuLabel })).max(50).optional(),
})).max(20)

export function nativeContextMenuItem(
  item: NativeContextMenuItem,
  onPick: (id: string) => void,
): Electron.MenuItemConstructorOptions {
  if (item.submenu) {
    return { label: item.label, submenu: item.submenu.map((child) => nativeContextMenuItem(child, onPick)) }
  }
  return { label: item.label, click: () => onPick(item.id) }
}

export function attachContextMenu(
  win: BrowserWindow,
  getQuoteTabId: () => string | null,
  takeElementItems: () => NativeContextMenuItem[],
  workspaceContents: WebContents = win.webContents,
  pasteGestures?: Pick<PasteGestures, 'note'> | null,
): void {
  win.webContents.on('context-menu', (_event, params) => {
    const quoteContextTabId = getQuoteTabId()
    const menuItems: Electron.MenuItemConstructorOptions[] = []

    const elementItems = takeElementItems()
    if (elementItems.length) {
      for (const item of elementItems) {
        menuItems.push(nativeContextMenuItem(item, (id) => workspaceContents.send('solus:context-menu-item', id)))
      }
      menuItems.push({ type: 'separator' })
    }

    const linkUrl = isSafeExternalUrl(params.linkURL) ? params.linkURL : null
    const openLink = conversationLinkAction(
      linkUrl,
      params.selectionText,
      quoteContextTabId,
      params.isEditable,
      (url, sourceTabId) => workspaceContents.send('solus:open-selected-link', url, sourceTabId),
    )
    if (openLink) menuItems.push(openLink)
    const browserUrl = defaultBrowserUrl(linkUrl, params.selectionText, params.isEditable)
    if (browserUrl) {
      menuItems.push({ label: 'Open in default browser', click: () => void shell.openExternal(browserUrl) })
    }
    if (linkUrl) {
      menuItems.push(
        { type: 'separator' },
        { label: 'Copy Link', click: () => clipboard.writeText(linkUrl) },
      )
    }
    if (openLink || browserUrl) menuItems.push({ type: 'separator' })

    if (params.misspelledWord) {
      for (const suggestion of params.dictionarySuggestions.slice(0, 5)) {
        menuItems.push({
          label: suggestion,
          click: () => win.webContents.replaceMisspelling(suggestion),
        })
      }
      if (params.dictionarySuggestions.length === 0) {
        menuItems.push({ label: 'No suggestions', enabled: false })
      }
      menuItems.push({ type: 'separator' })
    }

    if (params.mediaType === 'image') {
      menuItems.push({
        label: 'Copy Image',
        click: () => win.webContents.copyImageAt(params.x, params.y),
      })
      menuItems.push({ type: 'separator' })
    }

    menuItems.push(
      { label: 'Cut', role: 'cut', enabled: params.editFlags.canCut },
      { label: 'Copy', role: 'copy', enabled: params.editFlags.canCopy },
      pasteGestures
        ? { label: 'Paste', enabled: params.editFlags.canPaste, click: () => { pasteGestures.note(win.webContents); win.webContents.paste() } }
        : { label: 'Paste', role: 'paste', enabled: params.editFlags.canPaste },
      { type: 'separator' },
      { label: 'Select All', role: 'selectAll', enabled: params.editFlags.canSelectAll },
    )

    if (quoteContextTabId && params.selectionText && !params.isEditable) {
      const sourceTabId = quoteContextTabId
      menuItems.push({ type: 'separator' })
      menuItems.push({
        label: 'Cite',
        icon: citeIcon,
        click: () => workspaceContents.send('solus:quote-selection', params.selectionText, sourceTabId),
      })
      menuItems.push({
        label: 'Ask in New Session',
        click: () => workspaceContents.send(
          'solus:ask-selection-in-new-session',
          params.selectionText,
          sourceTabId,
        ),
      })
    }

    Menu.buildFromTemplate(menuItems).popup({ window: win })
  })
}

