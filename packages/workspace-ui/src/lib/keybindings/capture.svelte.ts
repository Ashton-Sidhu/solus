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

class BindingCapture {
  id = $state<string | null>(null)
  private held = $state<string[]>([])
  private commit: ((combo: KeyCombo) => void) | null = null
  private listener: ((e: KeyboardEvent) => void) | null = null

  start(id: string, commit: (combo: KeyCombo) => void): void {
    this.detach()
    this.id = id
    this.held = []
    this.commit = commit
    this.listener = (e) => this.handle(e)
    window.addEventListener('keydown', this.listener, { capture: true })
  }

  cancel(): void {
    this.detach()
    this.id = null
    this.held = []
  }

  get pendingText(): string {
    return this.held.length > 0 ? this.held.join(' ') : 'Press keys'
  }

  private detach(): void {
    if (this.listener) window.removeEventListener('keydown', this.listener, { capture: true })
    this.listener = null
    this.commit = null
  }

  private handle(e: KeyboardEvent): void {
    e.preventDefault()
    e.stopImmediatePropagation()
    if (e.code === 'Escape') {
      this.cancel()
      return
    }
    const combo = comboFromEvent(e)
    if (!combo) {
      this.held = heldModifiers(e)
      return
    }
    const commit = this.commit
    this.cancel()
    commit?.(combo)
  }
}

export const bindingCapture = new BindingCapture()
