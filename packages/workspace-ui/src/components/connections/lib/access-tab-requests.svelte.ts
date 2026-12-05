class AccessTabRequest {
  serverId = $state<string | null>(null)

  ask(serverId: string): void {
    this.serverId = serverId
  }

  take(serverId: string): boolean {
    if (this.serverId !== serverId) return false
    this.serverId = null
    return true
  }
}

export const pairCodeRequest = new AccessTabRequest()

class ApproveSignInRequest {
  serverId = $state<string | null>(null)
  #requestId: string | null = null

  ask(serverId: string, requestId: string | null = null): void {
    this.#requestId = requestId
    this.serverId = serverId
  }

  take(serverId: string): { requestId: string | null } | undefined {
    if (this.serverId !== serverId) return undefined
    this.serverId = null
    return { requestId: this.#requestId }
  }
}

export const approveSignInRequest = new ApproveSignInRequest()
