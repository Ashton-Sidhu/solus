import { Listeners } from '../../lib/listeners'

export function questionAttachmentDraftPrefix(hostId: string, sessionId: string, accountScope?: string): string {
  const sessionKey = accountScope === undefined ? sessionId : [sessionId, accountScope]
  return `${hostId}:question-${encodeURIComponent(JSON.stringify(sessionKey))}-`
}

export function questionAttachmentDraftKey(
  hostId: string,
  sessionId: string,
  questionId: string,
  itemId: string,
  accountScope?: string,
): string {
  return `${questionAttachmentDraftPrefix(hostId, sessionId, accountScope)}${encodeURIComponent(JSON.stringify([questionId, itemId]))}`
}

export class QuestionAttachmentPreparations {
  readonly changes = new Listeners()
  private readonly counts = new Map<string, number>()

  isPreparing(draftKey: string): boolean {
    return (this.counts.get(draftKey) ?? 0) > 0
  }

  start(draftKey: string): () => void {
    this.counts.set(draftKey, (this.counts.get(draftKey) ?? 0) + 1)
    this.changes.notify()
    let isFinished = false
    return () => {
      if (isFinished) return
      isFinished = true
      const count = (this.counts.get(draftKey) ?? 1) - 1
      if (count > 0) this.counts.set(draftKey, count)
      else this.counts.delete(draftKey)
      this.changes.notify()
    }
  }
}
