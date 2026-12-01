import type { CodeLanguage } from './code-languages'

/** What an `EditorField` edits: code in the code editor, or Markdown prose in the plain text editor. */
export type EditorFieldLanguage = CodeLanguage | 'markdown'

/**
 * A word in the field's header about what is wrong, or close to wrong. It
 * always shows with its icon, never as a coloured dot alone. A problem also
 * turns the frame red; a warning does not.
 */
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

/** The length shows in the last tenth of the limit, as a warning, and past it, as a problem. */
export function lengthStatus(length: number, maxLength: number | undefined): EditorFieldStatus | null {
  if (!maxLength || length < maxLength * 0.9) return null
  return {
    tone: length > maxLength ? 'problem' : 'warning',
    text: `${length.toLocaleString('en-US')} / ${maxLength.toLocaleString('en-US')}`,
  }
}

/** The header has room for one status: a problem before a warning, and the owner's before the length's. */
export function headerStatus(owner: EditorFieldStatus | null, length: EditorFieldStatus | null): EditorFieldStatus | null {
  if (owner?.tone === 'problem') return owner
  if (length?.tone === 'problem') return length
  return owner ?? length
}

/** "64 words", for prose; nothing while the field is empty. */
export function wordsLabel(text: string): string | null {
  const count = text.match(/\S+/g)?.length ?? 0
  if (count === 0) return null
  return count === 1 ? '1 word' : `${count.toLocaleString('en-US')} words`
}
