import type { Input } from 'electron'
import type { GuestShortcut } from '@solus/contracts/host-api'

interface BrowserShortcutEvent {
  preventDefault(): void
}

interface BrowserShortcutContents {
  on(
    event: 'before-input-event',
    listener: (event: BrowserShortcutEvent, input: Input) => void,
  ): void
}

export function isApplicationReloadInput(input: Input, platform = process.platform): boolean {
  const hasPlatformModifier = platform === 'darwin' ? input.meta : input.control
  return input.type === 'keyDown'
    && input.code === 'KeyR'
    && hasPlatformModifier
    && !input.isAutoRepeat
    && !input.alt
    && !input.shift
    && (platform === 'darwin' ? !input.control : !input.meta)
}

export function preserveApplicationReloadShortcut(
  inputContents: BrowserShortcutContents,
  reloadApplication: () => void,
): void {
  inputContents.on('before-input-event', (event, input) => {
    if (!isApplicationReloadInput(input)) return
    event.preventDefault()
    reloadApplication()
  })
}

export function matchGuestShortcut(input: Input, shortcuts: readonly GuestShortcut[]): GuestShortcut | null {
  if (input.type !== 'keyDown') return null
  return shortcuts.find((shortcut) =>
    shortcut.code === input.code
    && shortcut.alt === input.alt
    && shortcut.shift === input.shift
    && shortcut.meta === input.meta
    && shortcut.ctrl === input.control,
  ) ?? null
}

export function forwardGuestShortcuts(
  inputContents: BrowserShortcutContents,
  shortcuts: () => readonly GuestShortcut[],
  forward: (shortcut: GuestShortcut) => void,
): void {
  inputContents.on('before-input-event', (event, input) => {
    const shortcut = matchGuestShortcut(input, shortcuts())
    if (!shortcut) return
    event.preventDefault()
    if (!input.isAutoRepeat) forward(shortcut)
  })
}
