import type { CodeLanguage } from './code-languages'

export type EditorFieldLanguage = CodeLanguage | 'markdown'

export interface EditorFieldStatus {
  tone: 'problem' | 'warning'
  text: string
}

const LANGUAGE_LABELS: { [Language in EditorFieldLanguage]: string } = {
  css: 'CSS',
  shell: 'Shell',
  json: 'JSON',
  typescript: 'TypeScript',
  markdown: 'Markdown',
  text: 'Text',
}

export function languageLabel(language: EditorFieldLanguage): string {
  return LANGUAGE_LABELS[language]
}

export function lengthStatus(length: number, maxLength: number | undefined): EditorFieldStatus | null {
  if (!maxLength || length < maxLength * 0.9) return null
  return {
    tone: length > maxLength ? 'problem' : 'warning',
    text: `${length.toLocaleString('en-US')} / ${maxLength.toLocaleString('en-US')}`,
  }
}

export function headerStatus(owner: EditorFieldStatus | null, length: EditorFieldStatus | null): EditorFieldStatus | null {
  if (owner?.tone === 'problem') return owner
  if (length?.tone === 'problem') return length
  return owner ?? length
}

export function wordsLabel(text: string): string | null {
  const count = text.match(/\S+/g)?.length ?? 0
  if (count === 0) return null
  return count === 1 ? '1 word' : `${count.toLocaleString('en-US')} words`
}
