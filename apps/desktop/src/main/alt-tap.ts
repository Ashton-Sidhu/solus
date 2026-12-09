import type { Input } from 'electron'

export type AltTapInput = Pick<Input, 'type' | 'key' | 'code' | 'control' | 'shift' | 'meta' | 'isAutoRepeat'>

export class AltTap {
  #pressedAltCode: string | null = null

  constructor(private readonly onTap: () => void) {}

  key(input: AltTapInput): void {
    const pressedAltCode = this.#pressedAltCode
    if (input.isAutoRepeat && input.code === pressedAltCode) return
    this.cancel()
    if (input.type === 'keyUp' && input.code === pressedAltCode) {
      this.onTap()
      return
    }
    const isLoneAltPress = input.type === 'keyDown'
      && input.key === 'Alt'
      && pressedAltCode === null
      && !input.isAutoRepeat
      && !input.control
      && !input.shift
      && !input.meta
    if (isLoneAltPress) this.#pressedAltCode = input.code
  }

  cancel(): void {
    this.#pressedAltCode = null
  }
}
