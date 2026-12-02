import { tick, untrack } from 'svelte'

/**
 * Keeps the keyboard in a region whose controls change by themselves, such
 * as the steps of a setup that the host moves. When the control that had the
 * focus is gone after `viewKey` changed, the first control of the open step
 * (`[data-step-controls]`) takes it. A person who moved the focus out of the
 * region keeps it there.
 */
export function keepFocusIn(region: () => HTMLElement | null, viewKey: () => string): void {
  let wasInside = false

  $effect(() => {
    const element = region()
    if (!element) return
    const onFocusIn = () => { wasInside = true }
    // A control that goes away gives no next target: that is not the person's move.
    const onFocusOut = (event: FocusEvent) => { if (event.relatedTarget instanceof Node && !element.contains(event.relatedTarget)) wasInside = false }
    element.addEventListener('focusin', onFocusIn)
    element.addEventListener('focusout', onFocusOut)
    return () => {
      element.removeEventListener('focusin', onFocusIn)
      element.removeEventListener('focusout', onFocusOut)
    }
  })

  $effect(() => {
    viewKey()
    const element = untrack(region)
    if (!element || !wasInside) return
    void tick().then(() => {
      if (!element.isConnected || element.contains(document.activeElement)) return
      element.querySelector<HTMLElement>('[data-step-controls] :is(input, button):not([disabled])')?.focus({ preventScroll: true })
    })
  })
}
