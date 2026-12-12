import { FitAddon } from '@xterm/addon-fit'
import { Terminal } from '@xterm/xterm'
import '@xterm/xterm/css/xterm.css'
import { serverConnections } from '@solus/client-core/server-connections'
import type { Place } from '@solus/contracts/types'
import { ownerWindowOf } from '../../../lib/owner-window'

export function openTerminal(
  element: HTMLElement,
  place: Place,
  shortcut: (event: KeyboardEvent) => boolean,
  status: (message: string, ended: boolean) => void,
) {
  const owner = ownerWindowOf(element)
  const id = crypto.randomUUID()
  const api = serverConnections.apiFor(place.serverId)
  const terminal = new Terminal({
    fontSize: 13,
    fontFamily: 'ui-monospace, SFMono-Regular, Consolas, monospace',
    disableStdin: true,
    minimumContrastRatio: 4.5,
    scrollback: 5000,
  })
  const fit = new FitAddon()
  terminal.loadAddon(fit)
  terminal.open(element)
  terminal.attachCustomKeyEventHandler((event) => {
    if (event.type === 'keydown' && shortcut(event)) return false
    event.stopPropagation()
    return true
  })

  let live = true
  let connected = false
  function close() {
    if (!connected) return
    connected = false
    terminal.options.disableStdin = true
    void api.terminal({ kind: 'close', id }).catch(() => {})
  }

  function disconnect() {
    live = false
    close()
  }

  function fail(error: Error) {
    if (!live) return
    disconnect()
    status(error.message || 'Terminal disconnected', true)
  }

  function resize() {
    if (element.clientWidth && element.clientHeight) fit.fit()
  }

  const observer = new owner.ResizeObserver(resize)
  observer.observe(element)
  resize()

  terminal.onResize(({ cols, rows }) => {
    if (connected) void api.terminal({ kind: 'resize', id, cols, rows }).catch(fail)
  })

  terminal.onData((data) => {
    if (!connected) return
    if (data.length > 65536) {
      status('Paste up to 64 KiB at a time', false)
      return
    }
    status('', false)
    void api.terminal({ kind: 'write', id, data }).catch(fail)
  })

  async function start() {
    const { cols, rows } = terminal
    await api.terminal({ kind: 'open', id, cwd: place.path, cols, rows })
    connected = true
    if (!live) return close()
    if (cols !== terminal.cols || rows !== terminal.rows) {
      await api.terminal({ kind: 'resize', id, cols: terminal.cols, rows: terminal.rows })
    }
    if (!live) return
    terminal.options.disableStdin = false
    status('', false)
    while (live && connected) {
      const output = await api.terminal({ kind: 'read', id })
      if (!live || !connected || !output) return
      if (output.data) await new Promise<void>((done) => terminal.write(output.data, done))
      if (output.exitCode !== undefined && live) {
        connected = false
        terminal.options.disableStdin = true
        status(`Shell exited with code ${output.exitCode}`, true)
      }
    }
  }
  void start().catch(fail)

  return {
    theme() {
      const style = owner.getComputedStyle(element)
      terminal.options.theme = { background: style.backgroundColor, foreground: style.color, cursor: style.color }
    },
    focus() {
      resize()
      terminal.focus()
    },
    disconnect,
    dispose() {
      disconnect()
      observer.disconnect()
      terminal.dispose()
    },
  }
}
