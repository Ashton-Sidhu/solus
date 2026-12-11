import type { PermissionAsk, QuestionAsk } from '@solus/contracts/notifications'
import { questionKey } from '@solus/contracts/question-answer'
import { REQUEST_NOT_ANSWERABLE_CODE, type NormalizedEvent, type PermissionOption } from '@solus/contracts/types'
import { z } from 'zod'

export type PermissionRequestEvent = Extract<NormalizedEvent, { type: 'permission_request' }>
export type QuestionRequestEvent = Extract<NormalizedEvent, { type: 'question_request' }>

const textSchema = z.string().optional().catch(undefined)
const approvalTargetSchema = z.object({
  command: textSchema,
  file_path: textSchema,
  notebook_path: textSchema,
  url: textSchema,
  changes: z.array(z.object({ path: z.string() })).optional().catch(undefined),
})

export function permissionAsk(event: PermissionRequestEvent): PermissionAsk {
  return {
    kind: 'permission',
    tool: event.toolName,
    options: event.options.flatMap(({ id, label, kind }) => kind === 'allow' || kind === 'deny' ? [{ id, label, kind }] : []),
    takesFeedback: !!event.supportsFeedback,
  }
}

export function questionAsk(event: QuestionRequestEvent): QuestionAsk {
  const [question, ...others] = event.questions
  if (!question || others.length > 0 || (event.kind && event.kind !== 'standard')) return { kind: 'question' }
  return {
    kind: 'question',
    answer: { key: questionKey(question), options: question.options.map((option) => option.label), multiSelect: question.multiSelect },
  }
}

export function requestText(event: PermissionRequestEvent | QuestionRequestEvent): string | undefined {
  if (event.type === 'question_request') return event.questions[0]?.question
  const target = approvalTargetSchema.safeParse(event.toolInput ?? {}).data
  return target?.command ?? target?.file_path ?? target?.notebook_path ?? target?.url
    ?? (target?.changes?.map((change) => change.path).join(', ') || undefined) ?? event.toolDescription ?? event.toolName
}

export interface PendingQuestion {
  key: string
  question: string
  header?: string
  options: string[]
  multiSelect: boolean
}

export type PendingInputDescription =
  | { kind: 'question'; questionId: string; isMcpElicitation: boolean; questions: PendingQuestion[] }
  | {
      kind: 'plan'
      questionId: string
      planToolUseId?: string
      planContent: string
      blocking: boolean
      allowOptionId?: string
      denyOptionId?: string
    }
  | { kind: 'permission'; toolName: string }

export function describePendingInput(events: readonly NormalizedEvent[]): PendingInputDescription | null {
  for (let i = events.length - 1; i >= 0; i--) {
    const event = events[i]

    if (event.type === 'question_request') {
      const questions = event.questions.map((question) => {
        const pendingQuestion: PendingQuestion = {
          key: questionKey(question),
          question: question.question,
          options: question.options.map((option) => option.label),
          multiSelect: question.multiSelect,
        }
        if (question.header) pendingQuestion.header = question.header
        return pendingQuestion
      })
      return {
        kind: 'question',
        questionId: event.questionId,
        isMcpElicitation: event.kind === 'mcp_form' || event.kind === 'mcp_url',
        questions,
      }
    }

    if (event.type === 'permission_request') {
      return { kind: 'permission', toolName: event.toolName }
    }

    if (event.type === 'plan') {
      const plan: Extract<PendingInputDescription, { kind: 'plan' }> = {
        kind: 'plan',
        questionId: event.questionId,
        planContent: event.planContent,
        blocking: event.options.length > 0,
      }
      if (event.planToolUseId) plan.planToolUseId = event.planToolUseId
      Object.assign(plan, pickOptionIds(event.options))
      return plan
    }
  }
  return null
}

interface PendingOptionIds {
  allowOptionId?: string
  denyOptionId?: string
}

function pickOptionIds(options: readonly PermissionOption[]): PendingOptionIds {
  const allow = options.find((o) => o.kind === 'allow')
  const deny = options.find((o) => o.kind === 'deny')
  const ids: PendingOptionIds = {}
  if (allow) ids.allowOptionId = allow.id
  if (deny) ids.denyOptionId = deny.id
  return ids
}

export function formatPendingInputReport(events: readonly NormalizedEvent[]): string | null {
  const reports = events.flatMap((event): string[] => {
    if (event.type === 'question_request') {
      return event.questions.map((question) => {
        const options = question.options
          .map((option) => `- ${option.label}${option.description ? ` — ${option.description}` : ''}`)
          .join('\n')
        return [
          question.header ? `${question.header}: ${question.question}` : question.question,
          options,
        ].filter(Boolean).join('\n')
      })
    }

    if (event.type === 'permission_request') {
      const input = event.toolInput && Object.keys(event.toolInput).length
        ? `\nInput: ${JSON.stringify(event.toolInput)}`
        : ''
      return [`Permission requested for ${event.toolName}${event.toolDescription ? ` — ${event.toolDescription}` : ''}${input}`]
    }

    if (event.type === 'plan') {
      return [`Plan awaiting approval:\n${event.planContent}`]
    }

    return []
  })

  return reports.length ? reports.join('\n\n') : null
}

export class RequestNotAnswerableError extends Error {
  readonly code = REQUEST_NOT_ANSWERABLE_CODE

  constructor() {
    super('This request can no longer be answered.')
    this.name = 'RequestNotAnswerableError'
  }
}
