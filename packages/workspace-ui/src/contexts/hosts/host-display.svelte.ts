import { defaultHostDisplay, displayHosts, readHostDisplay, toggleHostDisplay, type HostDisplay } from '@solus/client-core/host-display'

const key = 'solus.host-display'

function read(): HostDisplay {
  try {
    return readHostDisplay(JSON.parse(globalThis.localStorage?.getItem(key) ?? 'null'))
  } catch {
    return defaultHostDisplay
  }
}

let display = $state.raw(read())

globalThis.window?.addEventListener('storage', (event) => {
  if (event.key === key || event.key === null) display = read()
})

export const hostDisplay = {
  rows<T>(rows: readonly T[], idOf: (row: T) => string, showHidden = false) {
    return displayHosts(display, rows, idOf, showHidden)
  },
  has(flag: keyof HostDisplay, id: string) {
    return display[flag].includes(id)
  },
  toggle(flag: keyof HostDisplay, id: string) {
    const next = toggleHostDisplay(read(), flag, id)
    try {
      globalThis.localStorage.setItem(key, JSON.stringify(next))
      display = next
    } catch {
      void import('../../lib/toasts').then(({ toasts }) => toasts.error('Could not save the host display preference on this device.'))
    }
  },
}
