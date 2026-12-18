import { isQuestionTool, matchesQuestionTool } from '@solus/contracts/question-history'
import { planKey, type QuestionAnswer, type WireNormalizedEvent } from '@solus/contracts/types'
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

function questionTool(
  items: ReadonlyMap<string, TranscriptItem>, order: readonly string[], before: number, answer: QuestionAnswer,
) {
  for (let index = before - 1; index >= 0; index--) {
    const item = items.get(order[index]!)
    if (item?.kind === 'user') break
    if (item?.kind !== 'tool' || !isQuestionTool(item.toolName)) continue
    if (item.questionAnswer?.questionId === answer.questionId) return item
    if (!item.questionAnswer && matchesQuestionTool(answer, item.toolId, item.input ?? undefined)) return item
  }
  return null
}

export class TranscriptAnswers {
  private readonly rows = new Map<string, string>()

  constructor(private readonly items: Map<string, TranscriptItem>) {}

  record(
    order: readonly string[], { answer, timestamp }: Extract<WireNormalizedEvent, { type: 'question_answered' }>,
  ): Extract<TranscriptItem, { kind: 'answer' | 'tool' }> | null {
    if (this.rows.has(answer.questionId)) return null
    const tool = questionTool(this.items, order, order.length, answer)
    const id = tool?.id ?? `question-answer-${answer.questionId}`
    this.rows.set(answer.questionId, id)
    return tool ? { ...tool, questionAnswer: answer } : { kind: 'answer', id, answer, timestamp }
  }

  mergeHistory(order: string[], added: number): void {
    for (let index = 0; index < order.length; index++) {
      const item = this.items.get(order[index]!)
      if (index >= added && item?.kind === 'user') break
      if (item?.kind === 'tool' && item.questionAnswer) {
        this.rows.set(item.questionAnswer.questionId, item.id)
        continue
      }
      if (item?.kind !== 'answer') continue
      const { questionId } = item.answer
      const tool = questionTool(this.items, order, index, item.answer)
      const existing = this.rows.get(questionId)
      if (tool) {
        tool.questionAnswer = item.answer
        this.rows.set(questionId, tool.id)
      } else if (!existing || existing === item.id) {
        this.rows.set(questionId, item.id)
        continue
      }
      this.items.delete(item.id)
      order.splice(index, 1)
      if (index < added) added--
      index--
    }
  }
}
