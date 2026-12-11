export type MarkedText = ReadonlyArray<string>

function markedTextOf(error: object): MarkedText | null {
  if (!('i18nMessage' in error)) return null
  const text = error.i18nMessage
  return Array.isArray(text) && text.every((sentence) => typeof sentence === 'string') ? text : null
}

export function errorDisplayMessage(error: unknown, resolve: (message: string) => string): string | null {
  if (typeof error !== 'object' || error === null) return null
  const text = markedTextOf(error)
  if (text !== null) return text.map((sentence) => resolve(sentence)).join(' ')
  if (!('message' in error)) return null
  return typeof error.message === 'string' && error.message.trim().length > 0 ? error.message : null
}
