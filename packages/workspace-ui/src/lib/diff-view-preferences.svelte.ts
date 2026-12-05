import { parseChangeKinds, type ChangeKind } from '@solus/client-core/change-breakdown'


const STYLE_KEY = 'solus-diff-style'
const TOKEN_HIGHLIGHT_KEY = 'solus-diff-token-highlight'
const CHANGE_KIND_KEY = 'solus-diff-kind'

export type DiffStyle = 'unified' | 'split'

function readStorage(key: string): string | null {
  try {
    return globalThis.localStorage?.getItem(key) ?? null
  } catch {
    return null
  }
}

function writeStorage(key: string, value: string): void {
  try {
    globalThis.localStorage?.setItem(key, value)
  } catch {
  }
}

class DiffViewPreferences {
  changeKinds = $state<ChangeKind[] | null>(parseChangeKinds(readStorage(CHANGE_KIND_KEY)))

  setChangeKinds(kinds: ChangeKind[] | null): void {
    this.changeKinds = kinds
    writeStorage(CHANGE_KIND_KEY, JSON.stringify(kinds))
  }

  diffStyle = $state<DiffStyle>(readStorage(STYLE_KEY) === 'split' ? 'split' : 'unified')
  tokenHighlight = $state(readStorage(TOKEN_HIGHLIGHT_KEY) !== 'off')

  setDiffStyle(style: DiffStyle): void {
    this.diffStyle = style
    writeStorage(STYLE_KEY, style)
  }

  toggleTokenHighlight(): void {
    this.tokenHighlight = !this.tokenHighlight
    writeStorage(TOKEN_HIGHLIGHT_KEY, this.tokenHighlight ? 'on' : 'off')
  }
}

export const diffViewPreferences = new DiffViewPreferences()
