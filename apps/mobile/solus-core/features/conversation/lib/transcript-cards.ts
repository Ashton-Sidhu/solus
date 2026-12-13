import { isQuestionTool, parseQuestionInput } from '@solus/contracts/question-history'
import { planKey, type WireNormalizedEvent } from '@solus/contracts/types'
import { artifactFromCreated } from './artifacts'
import type { TranscriptItem } from './transcript-item'

export class TranscriptCards {
  private readonly updates = new Map<string, string>()

  constructor(private readonly id: (prefix: string) => string, private readonly append: (item: TranscriptItem) => void) {}

  apply(event: WireNormalizedEvent): boolean {
    if (event.type === 'browser_snapshot_captured') {
      this.append({ kind: 'browser_snapshot', id: this.id('snapshot'), snapshot: event.snapshot })
      return true
    }
    if (event.type === 'browser_recording_captured') {
      this.append({ kind: 'browser_recording', id: this.id('recording'), recording: event.recording })
      return true
    }
    if (event.type === 'automation_saved') {
      this.append({ kind: 'automation', id: this.id('automation'), name: event.name, automationId: event.automationId, trigger: event.trigger, enabled: event.enabled })
      return true
    }
    if (event.type === 'task_created') {
      this.append({ kind: 'task', id: this.id('task'), issueId: event.issueId, title: event.title, url: event.url })
      return true
    }
    if (event.type === 'work_created' || event.type === 'work_updated') return this.work(event)
    if (event.type === 'artifact_created') {
      if (event.kind === 'image' && event.path) this.append({ kind: 'image', id: this.id('image'), path: event.path })
      const render = artifactFromCreated(event)
      if (!render && event.kind === 'html' && event.html)
        this.append({ kind: 'inline_html', id: this.id('r'), html: event.html, title: event.title || 'Artifact' })
      if (render) this.append({ kind: 'artifact', id: this.id('r'), ...render })
      return true
    }
    return false
  }

  private work(event: Extract<WireNormalizedEvent, { type: 'work_created' | 'work_updated' }>): boolean {
    if (event.type === 'work_updated') {
      const applied = this.updates.get(event.workId)
      if (applied && applied >= event.updatedAt) return true
      this.updates.set(event.workId, event.updatedAt)
    }
    if (event.docType !== 'artifact') this.append({
      kind: 'document', id: this.id('work'), title: event.title, workId: event.workId, workType: event.docType,
      contentVersion: event.type === 'work_created' ? 1 : event.contentVersion, content: event.content,
    })
    else if (event.type === 'work_updated' && event.contentVersion) this.append({
      kind: 'artifact', id: this.id('r'), title: event.title, workId: event.workId, contentVersion: event.contentVersion, layout: event.layout,
    })
    return true
  }
}

export function planItem(
  sessionId: string, items: ReadonlyMap<string, TranscriptItem>, event: Extract<WireNormalizedEvent, { type: 'plan' }>, id: string,
): Extract<TranscriptItem, { kind: 'plan' }> {
  const planToolUseId = event.planToolUseId ?? event.questionId
  const planId = planKey(sessionId, planToolUseId)
  const plan = {
    planId, planToolUseId, content: event.planContent, filePath: event.planFilePath || null,
    questionId: event.questionId || null, options: event.options,
  }
  for (const item of items.values()) {
    if (item.kind === 'plan' && item.planId === planId)
      return { ...item, ...plan, decision: item.decision === 'earlier' ? 'pending' : item.decision }
  }
  return { kind: 'plan', id, ...plan, decision: 'pending' }
}

export function answeredItem(
  items: ReadonlyMap<string, TranscriptItem>, order: readonly string[],
  { answer, timestamp }: Extract<WireNormalizedEvent, { type: 'question_answered' }>,
): Extract<TranscriptItem, { kind: 'answer' | 'tool' }> | null {
  const id = `question-answer:${answer.questionId}`
  if (items.has(id)) return null
  for (let index = order.length - 1; index >= 0; index--) {
    const item = items.get(order[index]!)
    if (item?.kind === 'user') break
    if (item?.kind !== 'tool' || !isQuestionTool(item.toolName)) continue
    if (item.questionAnswer?.questionId === answer.questionId) return null
    if (item.questionAnswer) continue
    const questions = parseQuestionInput(item.input ?? undefined)?.questions
    if (item.toolId === answer.questionId || (questions?.length === answer.questions.length && questions.every((q, i) =>
      q.question === answer.questions[i]?.question && q.id === answer.questions[i]?.id)))
      return { ...item, questionAnswer: answer }
  }
  return { kind: 'answer', id, answer, timestamp }
}
