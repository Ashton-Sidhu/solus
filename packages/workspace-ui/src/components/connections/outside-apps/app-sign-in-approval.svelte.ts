import type { AppSignInRequest, SolusAPI } from '@solus/contracts/host-api'
import {
  appSignInErrorText,
  appSignInInput,
  UNKNOWN_HOST_TEXT,
  type AppSignInDecision,
  type AppSignInLinkTarget,
} from '../lib/app-sign-in'

export type AppSignInApi = Pick<SolusAPI, 'connectionsReadAppSignIn' | 'connectionsDecideAppSignIn'>

export type AppSignInPhase =
  | { kind: 'enter' }
  | { kind: 'reading' }
  | { kind: 'shown'; request: AppSignInRequest }
  | { kind: 'deciding'; request: AppSignInRequest; decision: AppSignInDecision }
  | { kind: 'done'; request: AppSignInRequest; decision: AppSignInDecision }

export interface AppSignInApprovalDeps {
  serverId: string
  api: AppSignInApi
  serverIdFor(hostId: string): string | null
  onOtherHost(serverId: string, requestId: string): void
}

export class AppSignInApproval {
  code = $state('')
  phase = $state<AppSignInPhase>({ kind: 'enter' })
  error = $state<string | null>(null)
  readonly #deps: AppSignInApprovalDeps
  #readCount = 0

  constructor(deps: AppSignInApprovalDeps) {
    this.#deps = deps
  }

  async submitCode(): Promise<void> {
    if (this.phase.kind === 'reading' || this.phase.kind === 'deciding') return
    const input = appSignInInput(this.code)
    if (input.kind === 'invalid') {
      this.error = 'Type the 8-character code from the app\'s sign-in page, as XXXX-XXXX.'
      return
    }
    if (input.kind === 'link') {
      await this.openLink(input.target)
      return
    }
    this.code = input.checkCode
    await this.#read({ checkCode: input.checkCode })
  }

  async openLink(target: AppSignInLinkTarget): Promise<void> {
    const serverId = this.#deps.serverIdFor(target.hostId)
    if (serverId === null) {
      this.phase = { kind: 'enter' }
      this.error = UNKNOWN_HOST_TEXT
      return
    }
    if (serverId !== this.#deps.serverId) {
      this.#deps.onOtherHost(serverId, target.requestId)
      return
    }
    await this.#read({ requestId: target.requestId })
  }

  async decide(decision: AppSignInDecision): Promise<void> {
    if (this.phase.kind !== 'shown') return
    const { request } = this.phase
    this.phase = { kind: 'deciding', request, decision }
    this.error = null
    try {
      await this.#deps.api.connectionsDecideAppSignIn({ requestId: request.requestId, decision })
      this.phase = { kind: 'done', request, decision }
    } catch (err) {
      this.phase = { kind: 'shown', request }
      this.error = appSignInErrorText(err instanceof Error ? err.message : String(err), decision)
    }
  }

  reset(): void {
    this.#readCount++
    this.code = ''
    this.phase = { kind: 'enter' }
    this.error = null
  }

  async #read(args: { requestId: string } | { checkCode: string }): Promise<void> {
    const readNumber = ++this.#readCount
    this.phase = { kind: 'reading' }
    this.error = null
    try {
      const request = await this.#deps.api.connectionsReadAppSignIn(args)
      if (readNumber !== this.#readCount) return
      this.phase = { kind: 'shown', request }
    } catch (err) {
      if (readNumber !== this.#readCount) return
      this.phase = { kind: 'enter' }
      this.error = appSignInErrorText(err instanceof Error ? err.message : String(err), 'read')
    }
  }
}
