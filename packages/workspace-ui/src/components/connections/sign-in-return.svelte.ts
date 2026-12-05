export interface SignInReturn {
  tabId: string
  serverId: string
  questionId: string
  conversationTitle: string
  providerLabel: string
}

export interface SignInReturnRoute {
  isOnHostPage: () => boolean
  showConversation: () => void
}

class SignInReturns {
  pending = $state<SignInReturn | null>(null)
  #route: SignInReturnRoute | null = null

  begin(target: SignInReturn, route: SignInReturnRoute): void {
    this.pending = target
    this.#route = route
  }

  cardClosed(questionId: string): void {
    if (this.pending?.questionId !== questionId) return
    const route = this.#route
    this.cancel()
    if (route?.isOnHostPage()) route.showConversation()
  }

  goBack(): void {
    const route = this.#route
    this.cancel()
    route?.showConversation()
  }

  cancel(): void {
    this.#route = null
    this.pending = null
  }
}

export const signInReturns = new SignInReturns()
