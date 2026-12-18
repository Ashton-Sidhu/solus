import type { BindingDef, KeyCombo } from './types'
import { CURRENT_KEYS, type KeyPlatform } from './key-platform'

export const isMac = CURRENT_KEYS.id === 'mac'


export const IS_WEB = globalThis.document?.documentElement.classList.contains('solus-web') ?? false

export function defaultCombo(def: BindingDef, keys: KeyPlatform = CURRENT_KEYS): KeyCombo | null {
  if (IS_WEB && def.web !== undefined) return def.web
  if (keys.primaryModifier === 'ctrl' && def.nonMac !== undefined) return def.nonMac
  return def.combo
}

function shortcutCode(e: KeyboardEvent): string {
  if (e.ctrlKey && e.shiftKey && !e.altKey && !e.metaKey) {
    if (e.code === 'Comma' || e.code === 'Period') return e.code
    if (e.key === '<' || e.key === ',') return 'Comma'
    if (e.key === '>' || e.key === '.') return 'Period'
  }
  return e.code
}

export function eventMatches(e: KeyboardEvent, combo: KeyCombo, keys: KeyPlatform = CURRENT_KEYS): boolean {
  if (shortcutCode(e) !== combo.code) return false
  if (!!combo.alt !== e.altKey) return false
  if (!!combo.shift !== e.shiftKey) return false
  const wanted = effectiveMods(combo, keys)
  if (wanted.meta !== e.metaKey) return false
  if (wanted.ctrl !== e.ctrlKey) return false
  return true
}


const TEXT_INPUT_CODES = new Set([
  'Slash', 'Backslash', 'Backquote', 'Comma', 'Period', 'Semicolon',
  'Quote', 'Equal', 'Minus', 'BracketLeft', 'BracketRight', 'Space',
  'IntlBackslash',
])

export function comboIsTextInput(combo: KeyCombo): boolean {
  if (combo.mod || combo.meta || combo.ctrl || combo.alt) return false
  return (
    /^Key[A-Z]$/.test(combo.code) ||
    /^Digit\d$/.test(combo.code) ||
    TEXT_INPUT_CODES.has(combo.code)
  )
}

const KEY_SYMBOLS = new Map<string, string>(Object.entries({
  Escape: 'Esc',
  Enter: '↵',
  Tab: '⇥',
  ArrowUp: '↑',
  ArrowDown: '↓',
  ArrowLeft: '←',
  ArrowRight: '→',
  BracketLeft: '[',
  BracketRight: ']',
  Slash: '/',
  Backquote: '`',
  Comma: ',',
  Semicolon: ';',
  Quote: "'",
  Equal: '=',
  Period: '.',
  Backslash: '\\',
}))

function codeToLabel(code: string, keys: KeyPlatform): string {
  const symbol = keys.keyLabel(code) ?? KEY_SYMBOLS.get(code)
  if (symbol) return symbol
  const m = code.match(/^Key([A-Z])$/)
  if (m) return m[1]
  const d = code.match(/^Digit(\d)$/)
  if (d) return d[1]
  return code
}

export function formatCombo(combo: KeyCombo, keys: KeyPlatform = CURRENT_KEYS): string[] {
  return [...keys.modifierLabels(combo), codeToLabel(combo.code, keys)]
}

export function formatComboText(combo: KeyCombo, keys: KeyPlatform = CURRENT_KEYS): string {
  return formatCombo(combo, keys).join(keys.separator)
}

const MODIFIER_CODES = new Set([
  'ShiftLeft', 'ShiftRight',
  'AltLeft', 'AltRight',
  'MetaLeft', 'MetaRight',
  'ControlLeft', 'ControlRight',
])

export function comboFromEvent(e: KeyboardEvent, keys: KeyPlatform = CURRENT_KEYS): KeyCombo | null {
  if (MODIFIER_CODES.has(e.code)) return null
  const combo: KeyCombo = { code: shortcutCode(e) }
  if (e.altKey) combo.alt = true
  if (e.shiftKey) combo.shift = true
  if (keys.primaryModifier === 'meta') {
    if (e.metaKey) combo.mod = true
    if (e.ctrlKey) combo.ctrl = true
  } else {
    if (e.ctrlKey) combo.mod = true
    if (e.metaKey) combo.meta = true
  }
  return combo
}

interface EffectiveModifiers {
  meta: boolean
  ctrl: boolean
}

function effectiveMods(combo: KeyCombo, keys: KeyPlatform): EffectiveModifiers {
  return {
    meta: !!combo.meta || (!!combo.mod && keys.primaryModifier === 'meta'),
    ctrl: !!combo.ctrl || (!!combo.mod && keys.primaryModifier === 'ctrl'),
  }
}

export function comboEquals(a: KeyCombo, b: KeyCombo, keys: KeyPlatform = CURRENT_KEYS): boolean {
  if (a.code !== b.code) return false
  if (!!a.alt !== !!b.alt) return false
  if (!!a.shift !== !!b.shift) return false
  const ma = effectiveMods(a, keys)
  const mb = effectiveMods(b, keys)
  return ma.meta === mb.meta && ma.ctrl === mb.ctrl
}

const ACCEL_KEY_NAMES = new Map<string, string>(Object.entries({
  Space: 'Space',
  Enter: 'Return',
  Tab: 'Tab',
  Backspace: 'Backspace',
  Delete: 'Delete',
  Escape: 'Escape',
  ArrowUp: 'Up',
  ArrowDown: 'Down',
  ArrowLeft: 'Left',
  ArrowRight: 'Right',
  Home: 'Home',
  End: 'End',
  PageUp: 'PageUp',
  PageDown: 'PageDown',
  Comma: ',',
  Period: '.',
  Slash: '/',
  Backquote: '`',
  Semicolon: ';',
  Quote: "'",
  Equal: '=',
  Minus: '-',
  BracketLeft: '[',
  BracketRight: ']',
  Backslash: '\\',
}))

function codeToAcceleratorKey(code: string): string | null {
  const name = ACCEL_KEY_NAMES.get(code)
  if (name) return name
  const m = code.match(/^Key([A-Z])$/)
  if (m) return m[1]
  const d = code.match(/^Digit(\d)$/)
  if (d) return d[1]
  const f = code.match(/^F(\d{1,2})$/)
  if (f) return code
  return null
}

export function comboToAccelerator(combo: KeyCombo, keys: KeyPlatform = CURRENT_KEYS): string | null {
  const key = codeToAcceleratorKey(combo.code)
  if (!key) return null
  const parts: string[] = []
  if (combo.mod) parts.push('CommandOrControl')
  if (combo.meta && !(combo.mod && keys.primaryModifier === 'meta')) parts.push(keys.metaAccelerator)
  if (combo.ctrl && !(combo.mod && keys.primaryModifier === 'ctrl')) parts.push('Control')
  if (combo.alt) parts.push('Alt')
  if (combo.shift) parts.push('Shift')
  parts.push(key)
  return parts.join('+')
}
