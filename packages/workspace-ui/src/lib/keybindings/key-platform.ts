import type { KeyCombo } from './types'

export interface KeyPlatform {
  id: 'mac' | 'windows' | 'linux'
  primaryModifier: 'meta' | 'ctrl'
  modifierLabels(combo: KeyCombo): string[]
  keyLabel(code: string): string | undefined
  separator: string
  metaAccelerator: 'Command' | 'Super'
  summonCombo: KeyCombo
}

export const MAC_KEYS: KeyPlatform = {
  id: 'mac',
  primaryModifier: 'meta',
  modifierLabels(combo) {
    const labels: string[] = []
    if (combo.mod || combo.meta) labels.push('⌘')
    if (combo.ctrl) labels.push('⌃')
    if (combo.alt) labels.push('⌥')
    if (combo.shift) labels.push('⇧')
    return labels
  },
  keyLabel: (code) => (code === 'Backspace' ? '⌫' : undefined),
  separator: '',
  metaAccelerator: 'Command',
  summonCombo: { alt: true, code: 'Space' },
}

function namedModifierKeys(id: 'windows' | 'linux', metaLabel: string): KeyPlatform {
  return {
    id,
    primaryModifier: 'ctrl',
    modifierLabels(combo) {
      const labels: string[] = []
      if (combo.mod || combo.ctrl) labels.push('Ctrl')
      if (combo.alt) labels.push('Alt')
      if (combo.shift) labels.push('Shift')
      if (combo.meta) labels.push(metaLabel)
      return labels
    },
    keyLabel: () => undefined,
    separator: '+',
    metaAccelerator: 'Super',
    summonCombo: { alt: true, shift: true, code: 'Space' },
  }
}

export const WINDOWS_KEYS = namedModifierKeys('windows', 'Win')
export const LINUX_KEYS = namedModifierKeys('linux', 'Super')

export function keyPlatformForNavigator(navigatorPlatform: string): KeyPlatform {
  if (navigatorPlatform.startsWith('Mac')) return MAC_KEYS
  if (navigatorPlatform.startsWith('Win')) return WINDOWS_KEYS
  return LINUX_KEYS
}

export function keyPlatformForNode(platform: string): KeyPlatform {
  if (platform === 'darwin') return MAC_KEYS
  if (platform === 'win32') return WINDOWS_KEYS
  return LINUX_KEYS
}

export const CURRENT_KEYS = keyPlatformForNavigator(globalThis.navigator?.platform ?? '')
