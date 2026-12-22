import type { AddMachineAsk, HostProvidersAsk } from '@solus/contracts/add-machine'
import type { CloudMachineAsk } from '@solus/contracts/cloud-machine-card'
import type { ContinueHostAsk } from '@solus/contracts/session-continuation'
import type { PermissionOption, QuestionItem, QuestionRequest, RequestExpiry } from '@solus/contracts/types'
import type { User } from '@solus/contracts/user'
import type { ToolCallCode } from '@solus/client-core/tool-call-code'
import { Listeners } from '../../../lib/listeners'
import { settle } from '../../../lib/settle'


export interface PendingPermission {
  questionId: string
  toolName: string
  description: string | null
  code: ToolCallCode | null
  options: PermissionOption[]
  turnAuthor?: User
  supportsFeedback?: true
  expired?: RequestExpiry
  subagent?: string
}

export interface PendingQuestion {
  questionId: string
  questions: QuestionItem[]
  responseMode?: 'message'
  kind?: QuestionRequest['kind']
  hostLink?: AddMachineAsk
  hostProviders?: HostProvidersAsk
  cloudMachine?: CloudMachineAsk
  continueHost?: ContinueHostAsk
  turnAuthor?: User
  expired?: RequestExpiry
}

export function hasOwnCard(question: Pick<PendingQuestion, 'kind'> | undefined): boolean {
  return question?.kind === 'secret' || question?.kind === 'host-link' || question?.kind === 'cloud-machine' || question?.kind === 'host-providers' || question?.kind === 'continue-host'
}

export type RequestAnswerState =
  | { readonly phase: 'answering' }
  | { readonly phase: 'failed'; readonly error: unknown }

const ANSWERING: RequestAnswerState = { phase: 'answering' }

export class RequestAnswers {
  readonly changes = new Listeners()
  private readonly states = new Map<string, RequestAnswerState>()

  state(questionId: string): RequestAnswerState | undefined {
    return this.states.get(questionId)
  }

  visibleQuestions(questions: readonly PendingQuestion[]): readonly PendingQuestion[] {
    if (!this.states.size || !questions.length) return questions
    return questions.filter((question) => this.states.get(question.questionId) !== ANSWERING)
  }

  async run(questionId: string, answer: () => Promise<boolean>, isOpen: () => boolean): Promise<boolean> {
    if (this.states.get(questionId) === ANSWERING) return false
    this.states.set(questionId, ANSWERING)
    this.changes.notify()
    const result = await settle(answer)
    const sent = result.ok && result.value
    if (sent || !isOpen()) this.states.delete(questionId)
    else this.states.set(questionId, { phase: 'failed', error: result.ok ? null : result.error })
    this.changes.notify()
    return sent
  }
}

export interface QueuedPrompt {
  queueId: string
  text: string
  clientPromptId?: string
}
