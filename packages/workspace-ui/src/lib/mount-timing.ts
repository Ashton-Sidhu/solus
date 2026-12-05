import { onMount } from 'svelte'

export const MOUNT_MEASURE_PREFIX = 'solus.mount.'


export function measureMount(name: string): void {
  const start = performance.now()
  onMount(() => {
    performance.measure(MOUNT_MEASURE_PREFIX + name, { start, end: performance.now() })
  })
}

export function measureOpenStep(name: string, start: number, detail?: { sessionId: string; tabId?: string; olderPage?: boolean; messageCount?: number }): void {
  performance.measure(`solus.open.${name}`, { start, end: performance.now(), detail })
}

export function transcriptPaintProfiler(): (tabId: string) => (() => void) | undefined {
  const startedAt = performance.now()
  let painted = false
  return (tabId) => {
    if (painted) return
    let frame: number | undefined
    const stop = () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      document.removeEventListener('visibilitychange', schedule)
    }
    const schedule = () => {
      if (frame !== undefined) cancelAnimationFrame(frame)
      if (document.visibilityState !== 'visible') return
      frame = requestAnimationFrame(() => {
        frame = requestAnimationFrame(() => {
          if (document.visibilityState !== 'visible') return
          painted = true
          performance.measure('solus.open.transcriptPaint', {
            start: startedAt, end: performance.now(), detail: { tabId },
          })
          stop()
        })
      })
    }
    document.addEventListener('visibilitychange', schedule)
    schedule()
    return stop
  }
}
