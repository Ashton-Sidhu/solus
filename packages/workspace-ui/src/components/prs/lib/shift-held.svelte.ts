import { isEditableTarget } from '../../../lib/keybindings/dispatcher.svelte'

export class ShiftHeld {
  isHeld = $state(false)

  listen(target: Window): () => void {
    const onKeydown = (event: KeyboardEvent): void => {
      this.isHeld =
        event.shiftKey &&
        !event.altKey &&
        !event.metaKey &&
        !event.ctrlKey &&
        !isEditableTarget(event.target)
    }
    const onKeyup = (event: KeyboardEvent): void => {
      if (event.key === 'Shift' || !event.shiftKey) this.isHeld = false
    }
    const release = (): void => {
      this.isHeld = false
    }
    target.addEventListener('keydown', onKeydown, true)
    target.addEventListener('keyup', onKeyup, true)
    target.addEventListener('blur', release)
    return () => {
      target.removeEventListener('keydown', onKeydown, true)
      target.removeEventListener('keyup', onKeyup, true)
      target.removeEventListener('blur', release)
      release()
    }
  }
}
