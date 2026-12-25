export function errorDisplayMessage(error: unknown): string | null {
  if (typeof error !== 'object' || error === null) return null
  if (!('message' in error)) return null
  return typeof error.message === 'string' && error.message.trim().length > 0 ? error.message : null
}
