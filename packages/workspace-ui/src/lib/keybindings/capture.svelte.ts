import { comboFromEvent, formatCombo, isMac } from './match'
import type { KeyCombo } from './types'

function heldModifiers(e: KeyboardEvent): string[] {
  const combo: KeyCombo = {
    mod: isMac ? e.metaKey : e.ctrlKey,
    ctrl: isMac && e.ctrlKey,
    meta: !isMac && e.metaKey,
    alt: e.altKey,
    shift: e.shiftKey,
    code: '',
  }
  return formatCombo(combo).slice(0, -1)
}

interface CaptureActions {
  commit: (combo: KeyCombo) => void
  remove?: () => void
}

class BindingCapture {
  id = $state<string | null>(null)
  heldKeys = $state.raw<string[]>([])
  private actions: CaptureActions | null = null
  private readonly onKeydown = (e: KeyboardEvent): void => this.handle(e)
  private readonly onKeyup = (e: KeyboardEvent): void => { this.heldKeys = heldModifiers(e) }

  start(id: string, actions: CaptureActions): void {
    this.detach()
    this.id = id
    this.heldKeys = []
    this.actions = actions
    window.addEventListener('keydown', this.onKeydown, { capture: true })
    window.addEventListener('keyup', this.onKeyup, { capture: true })
  }

  cancel(): void {
    this.detach()
    this.id = null
    this.heldKeys = []
  }

  private detach(): void {
    window.removeEventListener('keydown', this.onKeydown, { capture: true })
    window.removeEventListener('keyup', this.onKeyup, { capture: true })
    this.actions = null
  }

  private handle(e: KeyboardEvent): void {
    e.preventDefault()
    e.stopImmediatePropagation()
    if (e.repeat) return
    if (e.code === 'Escape') {
      this.cancel()
      return
    }
    const actions = this.actions
    if (e.code === 'Backspace' && heldModifiers(e).length === 0 && actions?.remove) {
      this.cancel()
      actions.remove()
      return
    }
    const combo = comboFromEvent(e)
    if (!combo) {
      this.heldKeys = heldModifiers(e)
      return
    }
    this.cancel()
    actions?.commit(combo)
  }
}

export const bindingCapture = new BindingCapture()
