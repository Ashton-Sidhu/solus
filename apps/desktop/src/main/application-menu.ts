import { Menu, type BrowserWindow, type WebContents } from 'electron'
import { AltTap } from './alt-tap'

function buildApplicationMenu(window: BrowserWindow): Menu {
  return Menu.buildFromTemplate([
    { label: 'File', submenu: [{ role: 'quit' }] },
    { role: 'editMenu' },
    {
      label: 'View',
      submenu: [
        { label: 'Reload', accelerator: 'Ctrl+R', click: () => window.webContents.reload() },
        { label: 'Toggle Developer Tools', click: () => window.webContents.toggleDevTools() },
        { type: 'separator' },
        { label: 'Toggle Full Screen', click: () => window.setFullScreen(!window.isFullScreen()) },
      ],
    },
    {
      label: 'Window',
      submenu: [
        { label: 'Minimize', click: () => window.minimize() },
        { label: 'Close', click: () => window.close() },
      ],
    },
  ])
}

export function openApplicationMenuOnAltTap(window: BrowserWindow): void {
  window.setMenuBarVisibility(false)
  const menu = buildApplicationMenu(window)
  const altTap = new AltTap(() => menu.popup({ window, x: 0, y: 0, sourceType: 'keyboard' }))

  const watch = (contents: WebContents): void => {
    contents.on('before-input-event', (_event, input) => altTap.key(input))
    contents.on('input-event', (_event, input) => {
      if (input.type === 'mouseDown' || input.type === 'mouseWheel') altTap.cancel()
    })
  }

  watch(window.webContents)
  window.webContents.on('did-attach-webview', (_event, browserContents) => watch(browserContents))
  window.on('blur', () => altTap.cancel())
}
