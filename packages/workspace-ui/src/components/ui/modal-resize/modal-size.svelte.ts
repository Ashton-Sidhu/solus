import {
  modalSizeStyle,
  readSavedModalSize,
  saveModalSize,
  type ModalAnchor,
  type ModalSize,
  type ModalSizeKey,
} from './modal-size'

export class ResizableModal {
  size = $state<ModalSize | null>(null)
  readonly style = $derived(modalSizeStyle(this.size))

  constructor(
    readonly key: ModalSizeKey,
    readonly anchor: ModalAnchor = 'center',
  ) {
    this.size = readSavedModalSize(key)
  }

  resize(size: ModalSize): void {
    this.size = size
  }

  commit(): void {
    saveModalSize(this.key, this.size)
  }

  reset(): void {
    this.size = null
    saveModalSize(this.key, null)
  }
}
