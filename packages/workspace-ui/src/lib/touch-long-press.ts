export class TouchLongPress {
  #timer: ReturnType<typeof setTimeout> | null = null
  #hasFired = false

  constructor(
    private readonly onPress: (event: PointerEvent) => void,
    private readonly delayMs = 500,
  ) {}

  start(event: PointerEvent): void {
    if (event.pointerType !== 'touch') return
    this.cancel()
    this.#timer = setTimeout(() => {
      this.#timer = null
      this.#hasFired = true
      this.onPress(event)
    }, this.delayMs)
  }

  cancel(): void {
    if (this.#timer) clearTimeout(this.#timer)
    this.#timer = null
  }

  consumeClick(): boolean {
    const hasFired = this.#hasFired
    this.#hasFired = false
    return hasFired
  }
}
