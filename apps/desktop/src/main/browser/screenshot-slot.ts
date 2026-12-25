
export interface ScreenshotGuest {
  isDestroyed(): boolean
  on(event: 'did-navigate' | 'destroyed', listener: () => void): void
}

interface ScreenshotSlot {
  holder: object | null
  readonly waiting: (() => void)[]
}

const slots = new WeakMap<ScreenshotGuest, ScreenshotSlot>()

function slotFor(guest: ScreenshotGuest): ScreenshotSlot {
  const existing = slots.get(guest)
  if (existing) return existing
  const slot: ScreenshotSlot = { holder: null, waiting: [] }
  const passOver = (): void => {
    if (slot.holder !== null) passTurn(slot)
  }
  guest.on('did-navigate', passOver)
  guest.on('destroyed', () => {
    slot.holder = null
    for (const start of slot.waiting.splice(0)) start()
  })
  slots.set(guest, slot)
  return slot
}

function passTurn(slot: ScreenshotSlot): void {
  slot.holder = null
  slot.waiting.shift()?.()
}

export function nudgeIfIdle(
  guest: ScreenshotGuest,
  timeoutMs: number,
  copy: () => Promise<Electron.NativeImage>,
): void {
  if (slotFor(guest).holder !== null) return
  void captureInTurn(guest, 'capturePage', timeoutMs, copy).catch(() => {})
}

export function captureInTurn<T>(
  guest: ScreenshotGuest,
  method: string,
  timeoutMs: number,
  copy: () => Promise<T>,
): Promise<T> {
  const slot = slotFor(guest)
  return new Promise<T>((resolve, reject) => {
    let gaveUp = false
    const timer = setTimeout(() => {
      gaveUp = true
      reject(new Error(
        `The browser guest did not answer ${method} within ${timeoutMs}ms: the page is not producing frames. `
        + 'Take the snapshot again. If it fails again, show the page in a pane (browser_navigate with action "open" and show true).',
      ))
    }, timeoutMs)

    const start = (): void => {
      if (gaveUp) {
        passTurn(slot)
        return
      }
      if (guest.isDestroyed()) {
        clearTimeout(timer)
        reject(new Error('The browser guest went away before it could be captured.'))
        passTurn(slot)
        return
      }
      const holder = {}
      slot.holder = holder
      let pending: Promise<T>
      try {
        pending = copy()
      } catch (error) {
        pending = Promise.reject(error)
      }
      pending
        .finally(() => {
          clearTimeout(timer)
          if (slot.holder === holder) passTurn(slot)
        })
        .then(resolve, reject)
    }

    if (slot.holder === null) start()
    else slot.waiting.push(start)
  })
}
