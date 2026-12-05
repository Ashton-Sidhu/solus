import type { Attachment } from 'svelte/attachments'


let observer: IntersectionObserver | undefined

function sharedObserver(): IntersectionObserver {
  observer ??= new IntersectionObserver((entries) => {
    for (const entry of entries) {
      if (!(entry.target instanceof HTMLElement)) continue
      entry.target.style.setProperty('--visible-animation-state', entry.isIntersecting ? 'running' : 'paused')
    }
  })
  return observer
}

export const pauseWhenOffscreen: Attachment<HTMLElement> = (element) => {
  const rows = sharedObserver()
  rows.observe(element)
  return () => rows.unobserve(element)
}
