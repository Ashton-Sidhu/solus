const TOUCH_QUERY = '(pointer: coarse)'
const FINE_POINTER_QUERY = '(any-pointer: fine)'

const AWAY_SETTLE_MS = 1_000

class RuntimeStore {
  isTouchDevice = $state(globalThis.window?.matchMedia(TOUCH_QUERY).matches ?? false)
  hasKeyboardPointer = $state(globalThis.window?.matchMedia(FINE_POINTER_QUERY).matches ?? true)
  isWindowForeground = $state(isWindowForeground())
  private awaySettleTimer: number | null = null

  get shouldSuppressFocus(): boolean {
    return this.isTouchDevice && !this.hasKeyboardPointer
  }

  constructor() {
    if (!globalThis.window) return

    const listen = (query: string, setter: (v: boolean) => void) => {
      const mq = window.matchMedia(query)
      mq.addEventListener('change', (e) => setter(e.matches))
    }

    listen(TOUCH_QUERY, (v) => this.isTouchDevice = v)
    listen(FINE_POINTER_QUERY, (v) => this.hasKeyboardPointer = v)

    const refreshWindowForeground = () => {
      if (this.awaySettleTimer !== null) {
        window.clearTimeout(this.awaySettleTimer)
        this.awaySettleTimer = null
      }
      const next = isWindowForeground()
      if (next === this.isWindowForeground) return
      if (next) {
        this.isWindowForeground = true
        return
      }
      this.awaySettleTimer = window.setTimeout(() => {
        this.awaySettleTimer = null
        if (!isWindowForeground()) this.isWindowForeground = false
      }, AWAY_SETTLE_MS)
    }
    window.addEventListener('focus', refreshWindowForeground)
    window.addEventListener('blur', refreshWindowForeground)
    document.addEventListener('visibilitychange', refreshWindowForeground)
  }
}

function isWindowForeground(): boolean {
  const doc = globalThis.document
  return doc?.visibilityState === 'visible' && doc.hasFocus()
}

export const runtime = new RuntimeStore()
