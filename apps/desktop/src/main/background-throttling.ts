import type { WebContents } from 'electron'

type ThrottlingHoldReason = 'voice-stream' | 'session-windows'

const heldReasons = new WeakMap<WebContents, Set<ThrottlingHoldReason>>()

export function holdBackgroundThrottlingOff(contents: WebContents, reason: ThrottlingHoldReason, isHeld: boolean): void {
  if (contents.isDestroyed()) return
  const reasons = heldReasons.get(contents) ?? new Set<ThrottlingHoldReason>()
  heldReasons.set(contents, reasons)
  if (isHeld) reasons.add(reason)
  else reasons.delete(reason)
  contents.setBackgroundThrottling(reasons.size === 0)
}
