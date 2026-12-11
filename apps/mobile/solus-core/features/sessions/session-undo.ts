import { Listeners } from '../../lib/listeners'

export interface UndoClaim {
  readonly isCurrent: () => boolean
  readonly finish: () => void
}

export interface UndoNotice {
  readonly action: 'Settled' | 'Snoozed' | 'Unpinned'
  readonly claim: UndoClaim
  readonly undo: () => Promise<void>
}

export class SessionUndo {
  readonly changes = new Listeners()
  private readonly claims = new Map<string, symbol>()
  private shown: UndoNotice | null = null
  private expiry: ReturnType<typeof setTimeout> | undefined

  constructor(private readonly noticeMs = 5_000) {}

  notice(): UndoNotice | null {
    return this.shown
  }

  begin(rowKey: string): UndoClaim {
    const token = Symbol()
    this.claims.set(rowKey, token)
    const isCurrent = () => this.claims.get(rowKey) === token
    if (this.shown && !this.shown.claim.isCurrent()) this.dismiss()
    return {
      isCurrent,
      finish: () => {
        if (isCurrent()) this.claims.delete(rowKey)
      },
    }
  }

  show(notice: UndoNotice): void {
    if (!notice.claim.isCurrent()) return
    this.dismiss()
    this.shown = {
      ...notice,
      undo: async () => {
        if (this.shown?.claim !== notice.claim || !notice.claim.isCurrent()) return
        this.dismiss()
        await notice.undo()
      },
    }
    this.changes.notify()
    this.expiry = setTimeout(() => this.dismiss(), this.noticeMs)
  }

  dismiss(): void {
    const previous = this.shown
    clearTimeout(this.expiry)
    if (previous === null) return
    this.shown = null
    previous.claim.finish()
    this.changes.notify()
  }
}

export async function undoListChange(
  action: 'snooze' | 'unpin',
  snoozedUntil: number | null,
  run: { readonly pin: () => Promise<boolean>; readonly snooze: (until: number | null) => Promise<boolean> },
): Promise<void> {
  if (action === 'snooze') {
    await run.snooze(null)
    return
  }
  if (!(await run.pin())) return
  if (snoozedUntil !== null && snoozedUntil > Date.now()) await run.snooze(snoozedUntil)
}
