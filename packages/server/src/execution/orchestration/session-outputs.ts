import { questionKey } from '@solus/contracts/question-answer'
import {
  ORCHESTRATION_LIMITS,
  sessionOutputKey,
  type ExchangeRequest,
  type SessionOutput,
} from '@solus/contracts/session-exchange'
import type { NormalizedEvent } from '@solus/contracts/types'
import { extractPlanTitle } from '../agents/plan-text'


export type ResolvedInput =
  | { kind: 'question'; questions: ReadonlyArray<{ id?: string; question: string }>; answers: Record<string, string> }
  | { kind: 'permission'; toolName?: string; allowed: boolean }
  | { kind: 'plan'; allowed: boolean; edited: boolean }

export function addOutput(outputs: SessionOutput[], output: SessionOutput): void {
  const key = sessionOutputKey(output)
  const at = outputs.findIndex((existing) => sessionOutputKey(existing) === key)
  if (at === -1) outputs.push(output)
  else if (output.kind === 'changed_files') outputs[at] = output
}

export function outputFromEvent(event: NormalizedEvent, sessionId: string): SessionOutput | null {
  if (event.type === 'plan' && event.planToolUseId) {
    return { kind: 'plan', sessionId, planToolUseId: event.planToolUseId, title: extractPlanTitle(event.planContent) }
  }
  if (event.type === 'work_created') return { kind: 'work', workId: event.workId, title: event.title, workType: event.docType }
  if (event.type === 'artifact_created' && event.workId) {
    return { kind: 'work', workId: event.workId, title: event.title ?? 'Artifact', workType: 'artifact' }
  }
  if (event.type === 'session_changed_files_updated' && event.paths.length) {
    return { kind: 'changed_files', sessionId, count: event.paths.length, paths: event.paths.slice(0, ORCHESTRATION_LIMITS.cardChangedPaths) }
  }
  return null
}

export function outputsFromAnswer(resolved: ResolvedInput): SessionOutput[] {
  if (resolved.kind === 'question') {
    return resolved.questions.map((question) => {
      const answer = resolved.answers[questionKey(question)]
      return answer ? { kind: 'question', question: question.question, answer } : { kind: 'question', question: question.question }
    })
  }
  if (resolved.kind === 'permission') return [{ kind: 'permission', tool: resolved.toolName ?? 'a tool', allowed: resolved.allowed }]
  return []
}

export function unansweredOutputs(request: ExchangeRequest | undefined): SessionOutput[] {
  if (request?.kind !== 'question') return []
  return request.question.questions.map((question) => ({ kind: 'question', question: question.question }))
}

export function answerText(resolved: ResolvedInput): string {
  if (resolved.kind === 'question') {
    return resolved.questions
      .map((question) => {
        const answer = resolved.answers[questionKey(question)]
        return answer ? `${question.question} → ${answer}` : null
      })
      .filter(Boolean)
      .join('\n') || '(handed the decision back)'
  }
  if (resolved.kind === 'plan') {
    if (!resolved.allowed) return 'Rejected the plan'
    return resolved.edited ? 'Approved the plan, with edits' : 'Approved the plan'
  }
  return `${resolved.allowed ? 'Allowed' : 'Denied'} ${resolved.toolName ?? 'the request'}`
}
