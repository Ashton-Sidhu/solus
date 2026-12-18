import { contextBridge, ipcRenderer } from 'electron'

ipcRenderer.on('solus:passkey-anchor', ({ ports: [port] }, guestId: number) => {
  const index: number = contextBridge.executeInMainWorld({
    args: [guestId],
    func: (id: number) => Array.from(document.querySelectorAll<Electron.WebviewTag>('webview')).findIndex(view => {
      try {
        return view.getWebContentsId() === id
      } catch {
        return false
      }
    }),
  })
  const view = document.querySelectorAll<Electron.WebviewTag>('webview')[index]
  if (!view) {
    port.close()
    return
  }

  function measure() {
    const rect = view.getBoundingClientRect()
    const x = Math.max(0, rect.left)
    const y = Math.max(0, rect.top)
    const width = Math.min(innerWidth, rect.right) - x
    const height = Math.min(innerHeight, rect.bottom) - y
    if (width <= 0 || height <= 0 || !view.checkVisibility({ checkOpacity: true, checkVisibilityCSS: true })) {
      port.close()
      stop()
      return
    }
    port.postMessage({ x, y, width, height })
  }

  const observer = new MutationObserver(measure)
  const size = new ResizeObserver(measure)
  function stop() {
    observer.disconnect()
    size.disconnect()
    window.removeEventListener('resize', measure)
    document.removeEventListener('visibilitychange', measure)
  }
  port.addEventListener('close', stop)
  port.start()
  for (let node: HTMLElement | null = view; node; node = node.parentElement) {
    observer.observe(node, { attributeFilter: ['style', 'class', 'hidden'] })
  }
  window.addEventListener('resize', measure)
  document.addEventListener('visibilitychange', measure)
  size.observe(view)
})
