const COMPLETION_MARKER = /^::browser-complete\{title="((?:[^"\\\r\n]|\\["\\])+)"\}$/

export const BROWSER_COMPLETION_STATUS = 'Browser activity complete'

export function browserCompletionTitle(text: string): string | null {
  const marker = COMPLETION_MARKER.exec(text.trim())
  return marker?.[1]?.replace(/\\(["\\])/g, '$1').trim() || null
}
