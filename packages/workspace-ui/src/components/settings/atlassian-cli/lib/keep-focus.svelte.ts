import { tick, untrack } from 'svelte'

export function keepFocusIn(region: () => HTMLElement | null, viewKey: () => string): void {
  let wasInside = false

  $effect(() => {
    const element = region()
    if (!element) return
    const onFocusIn = () => { wasInside = true }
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
