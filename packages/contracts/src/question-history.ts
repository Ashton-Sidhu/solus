import { z } from 'zod'
import type { QuestionAnswer, QuestionItem } from './types'

export function isQuestionTool(name: string | undefined): boolean {
  return !!name && /(?:^|[._])(?:AskUserQuestion|request_user_input)$/.test(name)
}

const inputSchema = z.object({
  questions: z.array(z.object({
    id: z.string().optional(),
    question: z.string(),
    header: z.string().optional(),
    options: z.array(z.object({ label: z.string(), description: z.string().optional() })).default([]),
    multiSelect: z.boolean().default(false),
  })),
  answers: z.record(z.string(), z.string()).optional(),
})

export function parseQuestionInput(input: string | undefined): {
  questions: QuestionItem[]
  answers?: Record<string, string>
} | undefined {
  if (!input) return undefined
  try {
    const parsed = inputSchema.safeParse(JSON.parse(input))
    return parsed.success ? parsed.data : undefined
  } catch {
    return undefined
  }
}

export function matchesQuestionTool(answer: QuestionAnswer, toolId: string | undefined, input: string | undefined): boolean {
  if (toolId === answer.questionId) return true
  const questions = parseQuestionInput(input)?.questions
  return questions?.length === answer.questions.length && questions.every((question, index) =>
    question.question === answer.questions[index]?.question && question.id === answer.questions[index]?.id)
}

export function questionReply(answer: QuestionAnswer): string {
  return answer.questions.map((question) => {
    const value = answer.answers[question.id ?? question.question]?.trim()
    return value ? `${question.question}\n${value}` : ''
  }).filter(Boolean).join('\n\n')
}
