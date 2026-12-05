
export const TYPING_REPEAT_MS = 3_000

export class TypingReporter {
  private readonly lastReportedAt = new Map<string, number>()

  constructor(
    private readonly send: (key: string, isTyping: boolean) => void,
    private readonly now: () => number = Date.now,
  ) {}

  keystroke(key: string): void {
    const at = this.now()
    const last = this.lastReportedAt.get(key)
    if (last !== undefined && at - last < TYPING_REPEAT_MS) return
    this.lastReportedAt.set(key, at)
    this.send(key, true)
  }

  stop(key: string): void {
    if (!this.lastReportedAt.delete(key)) return
    this.send(key, false)
  }

  clear(): void {
    this.lastReportedAt.clear()
  }
}
