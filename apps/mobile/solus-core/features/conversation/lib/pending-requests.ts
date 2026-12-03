import type { AddMachineAsk, HostProvidersAsk } from '@solus/contracts/add-machine'
import type { CloudMachineAsk } from '@solus/contracts/cloud-machine-card'
import type { ContinueHostAsk } from '@solus/contracts/session-continuation'
import type { PermissionOption, QuestionItem, QuestionRequest, RequestExpiry } from '@solus/contracts/types'
import type { User } from '@solus/contracts/user'

/** The requests a conversation holds open for the person, as the native client shows them. */

export interface PendingPermission {
  questionId: string
  toolName: string
  description: string | null
  options: PermissionOption[]
  /** Whose turn asks. Only this person answers (docs/plans/provider-terms-compliance.md
   *  decision 4). Absent when the card is the host's own work. */
  turnAuthor?: User
  /** A denial can carry the user's text to the agent that asked (Claude only). */
  supportsFeedback?: true
  /** Set when the request can no longer be answered. */
  expired?: RequestExpiry
}

export interface PendingQuestion {
  questionId: string
  questions: QuestionItem[]
  responseMode?: 'message'
  /** `secret`: a `request_secret` card, answered with `secretRequestAnswer`, never `respondQuestion`.
   *  `host-link`: the Add machine card of `add_host` (docs/plans/add-machine-card.md).
   *  `cloud-machine`: the machine card of a cloud machine tool (plans/035-cloud-machine-tools.md §6).
   *  `host-providers`: the Sign in card of `add_host` (docs/host-provider-sign-in.md).
   *  `continue-host`: the card of `continue_on_host` (docs/plans/continue-on-another-host.md decision 3). */
  kind?: QuestionRequest['kind']
  /** `host-link` only: what the agent asks to add. */
  hostLink?: AddMachineAsk
  /** `host-providers` only: the new host and the provider that the work needs there. */
  hostProviders?: HostProvidersAsk
  /** `cloud-machine` only: the choices the card collects. */
  cloudMachine?: CloudMachineAsk
  /** `continue-host` only: the targets, the host the agent named, and its reason. */
  continueHost?: ContinueHostAsk
  /** Whose turn asks. Only this person answers (docs/plans/provider-terms-compliance.md
   *  decision 4). Absent when the card is the host's own work. */
  turnAuthor?: User
  /** Set when the question can no longer be answered. */
  expired?: RequestExpiry
}

/** Host requests with their own controls in the transcript. */
export function hasOwnCard(question: Pick<PendingQuestion, 'kind'> | undefined): boolean {
  return question?.kind === 'secret' || question?.kind === 'host-link' || question?.kind === 'cloud-machine' || question?.kind === 'host-providers' || question?.kind === 'continue-host'
}

export interface QueuedPrompt {
  queueId: string
  text: string
  clientPromptId?: string
}
