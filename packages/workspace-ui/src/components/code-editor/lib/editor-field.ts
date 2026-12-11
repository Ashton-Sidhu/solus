import type { CodeLanguage } from './code-languages'

export type EditorFieldLanguage = CodeLanguage | 'markdown'

export interface EditorFieldStatus {
  tone: 'problem' | 'warning'
  text: string
}

export function lengthStatus(length: number, maxLength: number | undefined): EditorFieldStatus | null {
  if (!maxLength || length < maxLength * 0.9) return null
  return {
    tone: length > maxLength ? 'problem' : 'warning',
    text: `${length.toLocaleString('en-US')} / ${maxLength.toLocaleString('en-US')}`,
  }
}

export function shownFieldStatus(owner: EditorFieldStatus | null, length: EditorFieldStatus | null): EditorFieldStatus | null {
  if (owner?.tone === 'problem') return owner
  if (length?.tone === 'problem') return length
  return owner ?? length
}
