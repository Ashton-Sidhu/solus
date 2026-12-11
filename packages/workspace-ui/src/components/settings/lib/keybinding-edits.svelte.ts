import type { KeyCombo } from '../../../lib/keybindings/types'
import { comboEquals } from '../../../lib/keybindings/match'
import type { BindingId } from '../../../lib/keybindings/manifest'
import {
  effectiveCombo,
  withBinding,
  withBindingRemoved,
  withoutBinding,
  type BindingOverrides,
} from '../../../lib/keybindings/editing'

const SAVED_NOTICE_MS = 4_000

export interface KeybindingNotice {
  rowId: string
  isSaved: boolean
}

interface KeybindingStorage {
  read(): BindingOverrides
  write(overrides: BindingOverrides): boolean
}

export class KeybindingEdits {
  notice = $state.raw<KeybindingNotice | null>(null)
  private timer: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly storage: KeybindingStorage) {}

  noticeFor(rowId: string): KeybindingNotice | null {
    return this.notice?.rowId === rowId ? this.notice : null
  }

  assign(id: BindingId, combo: KeyCombo): void {
    const current = effectiveCombo(id, this.storage.read())
    if (current && comboEquals(current, combo)) return
    this.show({ rowId: id, isSaved: this.storage.write(withBinding(id, combo, this.storage.read())) })
  }

  remove(id: BindingId): void {
    this.show({ rowId: id, isSaved: this.storage.write(withBindingRemoved(id, this.storage.read())) })
  }

  reset(id: BindingId): void {
    this.show({ rowId: id, isSaved: this.storage.write(withoutBinding(id, this.storage.read())) })
  }

  resetAll() {
    const previous = $state.snapshot(this.storage.read())
    this.clear()
    return {
      isSaved: this.storage.write({}),
      undo: () => {
        this.clear()
        this.storage.write(previous)
      },
    }
  }

  show(notice: KeybindingNotice): void {
    this.clear()
    this.notice = notice
    if (notice.isSaved) this.timer = setTimeout(() => { this.notice = null }, SAVED_NOTICE_MS)
  }

  clear(): void {
    clearTimeout(this.timer)
    this.notice = null
  }
}
