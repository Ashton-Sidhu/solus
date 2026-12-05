import type { Attachment } from 'svelte/attachments'

const HOVER_INTENT_MS = 150

export function hoverIntent(onIntent: () => void): Attachment<HTMLElement> {
  return (element) => {
    let timer: ReturnType<typeof setTimeout> | undefined
    const cancel = () => {
      clearTimeout(timer)
      timer = undefined
    }
    const schedule = () => {
      cancel()
      timer = setTimeout(onIntent, HOVER_INTENT_MS)
    }
    element.addEventListener('pointerenter', schedule)
    element.addEventListener('pointerleave', cancel)
    element.addEventListener('focus', onIntent)
    return () => {
      cancel()
      element.removeEventListener('pointerenter', schedule)
      element.removeEventListener('pointerleave', cancel)
      element.removeEventListener('focus', onIntent)
    }
  }
}
