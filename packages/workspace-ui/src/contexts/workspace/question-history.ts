import type { Message, QuestionAnswer } from '@solus/contracts/types'
import { isQuestionTool, matchesQuestionTool } from '@solus/contracts/question-history'

export function recordQuestionAnswer(messages: Message[], answer: QuestionAnswer, timestamp: number): void {
  if (messages.some((message) => message.questionAnswer?.questionId === answer.questionId)) return
  for (let index = messages.length - 1; index >= 0; index--) {
    const message = messages[index]
    if (message.role === 'user') break
    if (!isQuestionTool(message.toolName) || message.questionAnswer) continue
    if (matchesQuestionTool(answer, message.toolId, message.toolInput)) {
      message.questionAnswer = answer
      return
    }
  }
  messages.push({ id: `question-answer-${answer.questionId}`, role: 'system', content: '', timestamp, questionAnswer: answer })
}
