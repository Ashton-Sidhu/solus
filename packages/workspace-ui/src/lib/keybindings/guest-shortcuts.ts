import type { GuestShortcut } from '@solus/contracts/host-api'
import { KEYBINDINGS, type BindingId } from './manifest'
import { effectiveCombo, type BindingOverrides } from './editing'
import { comboIsTextInput } from './match'
import type { BindingDef, KeyCombo, Scope } from './types'

const GUEST_BINDINGS_WITHOUT_ALT: ReadonlySet<BindingId> = new Set(['global.new-chat', 'global.copy-pane-target'])
const GUEST_SCOPES: ReadonlySet<Scope> = new Set(['global', 'browser-pane'])

export function guestShortcuts(overrides: BindingOverrides, mac: boolean): GuestShortcut[] {
  const shortcuts: GuestShortcut[] = []
  const seen = new Set<string>()
  for (const id of Object.keys(KEYBINDINGS) as BindingId[]) {
    const def: BindingDef = KEYBINDINGS[id]
    if (!GUEST_SCOPES.has(def.scope)) continue
    const combo = effectiveCombo(id, overrides)
    const combos = overrides[id] === null ? [] : [combo, ...(def.aliases ?? [])]
    for (const candidate of combos) {
      if (!candidate) continue
      if (!candidate.alt && (comboIsTextInput(candidate) || (def.scope !== 'browser-pane' && !GUEST_BINDINGS_WITHOUT_ALT.has(id)))) continue
      const shortcut = resolve(candidate, mac)
      const key = JSON.stringify(shortcut)
      if (seen.has(key)) continue
      seen.add(key)
      shortcuts.push(shortcut)
    }
  }
  return shortcuts
}

function resolve(combo: KeyCombo, mac: boolean): GuestShortcut {
  return {
    code: combo.code,
    alt: !!combo.alt,
    shift: !!combo.shift,
    meta: !!combo.meta || (!!combo.mod && mac),
    ctrl: !!combo.ctrl || (!!combo.mod && !mac),
  }
}

export function guestShortcutEvent(shortcut: GuestShortcut): KeyboardEvent {
  return new KeyboardEvent('keydown', {
    code: shortcut.code,
    altKey: shortcut.alt,
    shiftKey: shortcut.shift,
    metaKey: shortcut.meta,
    ctrlKey: shortcut.ctrl,
    cancelable: true,
  })
}
