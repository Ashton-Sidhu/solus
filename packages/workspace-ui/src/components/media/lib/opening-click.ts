export function ignoreOpeningClicks(dialog: HTMLElement) {
  let isOpeningGesture = true
  function handleClick(event: MouseEvent) {
    if (event.detail <= 1) isOpeningGesture = false
    if (!isOpeningGesture) return
    event.preventDefault()
    event.stopPropagation()
  }
  dialog.addEventListener('click', handleClick, { capture: true })
  return () => dialog.removeEventListener('click', handleClick, { capture: true })
}
