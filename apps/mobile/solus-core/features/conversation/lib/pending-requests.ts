import type { AddMachineAsk, HostProvidersAsk } from '@solus/contracts/add-machine'
import type { CloudMachineAsk } from '@solus/contracts/cloud-machine-card'
import type { ContinueHostAsk } from '@solus/contracts/session-continuation'
import type { PermissionOption, QuestionItem, QuestionRequest, RequestExpiry } from '@solus/contracts/types'
import type { User } from '@solus/contracts/user'


export interface PendingPermission {
  questionId: string
  toolName: string
  description: string | null
  options: PermissionOption[]
  turnAuthor?: User
  supportsFeedback?: true
  expired?: RequestExpiry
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

export interface QueuedPrompt {
  queueId: string
  text: string
  clientPromptId?: string
}
