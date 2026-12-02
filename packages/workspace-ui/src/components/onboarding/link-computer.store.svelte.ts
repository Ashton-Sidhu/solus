import { LOCAL_SERVER_ID } from '@solus/client-core/known-host'
import { serverConnections } from '@solus/client-core/server-connections'
import type { LinkCodeStatus } from '@solus/contracts/app-shortcuts'
import type { EnrollmentTicketStateResponse, HostRegistrationRequest, HostRegistrationStatus } from '@solus/contracts/uplink'

/** Whose account a link code links to, as Solus Cloud names it. */
export type LinkCodeAccount = NonNullable<EnrollmentTicketStateResponse['account']>

/** What the link page shows and enables in its footer. */
export type LinkComputerPhase = 'checking' | 'confirm' | 'linking' | 'failed' | 'expired' | 'used'

/**
 * The desktop link page (one-page-onboarding decision 12): a `solus://link` opened the
 * app with a link code. Any website can open such a link, so this only names the
 * account the code links to and waits; `link` runs only when the person confirms.
 */
class LinkComputerStore {
  /** The code to link with; null when no link page is open. */
  request = $state<HostRegistrationRequest | null>(null)
  /** The account and organization the code links to; null while checking or when Solus Cloud did not answer. */
  account = $state<LinkCodeAccount | null>(null)
  status = $state<LinkCodeStatus>('checking')
  phase = $state<LinkComputerPhase>('confirm')
  error = $state<string | null>(null)

  /**
   * Opens the link page for a code, or updates the open page once the main process hears
   * back from Solus Cloud with the account name and ticket state.
   */
  open(request: HostRegistrationRequest, account: LinkCodeAccount | null, status: LinkCodeStatus = 'ready'): void {
    const isSameTicket = this.request?.ticket === request.ticket
    if (isSameTicket && this.phase === 'linking') return
    if (isSameTicket) {
      this.account = account ?? this.account
      this.status = status
      if (this.phase !== 'failed') this.phase = phaseForStatus(status)
      return
    }
    this.request = request
    this.account = account
    this.status = status
    this.phase = phaseForStatus(status)
    this.error = null
  }

  /**
   * Registers this computer's host with the code, which links it (`registerAndLink`).
   * A host that is registered already to the same account keeps its registration and only
   * turns its link on; a host registered to another account is refused instead of silently
   * linking the wrong account. False keeps the page open with the reason.
   */
  async link(): Promise<boolean> {
    const request = this.request
    if (!request || this.phase !== 'confirm' && this.phase !== 'failed') return false
    this.phase = 'linking'
    this.error = null
    try {
      const api = serverConnections.apiFor(LOCAL_SERVER_ID)
      const before = await api.uplinkStatus()
      if (before.registration.registered) {
        const conflict = registrationConflictMessage(before.registration, request, this.account)
        if (conflict) return this.fail(conflict)
        const linked = before.link.linked ? before : await api.uplinkLink()
        if (!linked.link.linked) return this.fail(linked.link.error ?? 'Solus could not turn on the link for this computer. Try again.')
        this.phase = 'confirm'
        return true
      }
      const after = await api.uplinkRegister({ ticket: request.ticket, directoryUrl: request.directoryUrl })
      if (!after.link.linked) {
        return this.fail(after.link.error ?? 'Solus registered this computer, but could not turn on its link. Try again.')
      }
      this.phase = 'confirm'
      return true
    } catch (error) {
      return this.fail(error instanceof Error ? error.message : String(error))
    }
  }

  private fail(message: string): false {
    this.phase = 'failed'
    this.error = message
    return false
  }

  close(): void {
    this.request = null
    this.account = null
    this.status = 'checking'
    this.phase = 'confirm'
    this.error = null
  }
}

function registrationConflictMessage(
  status: Extract<HostRegistrationStatus, { registered: true }>,
  request: HostRegistrationRequest,
  account: LinkCodeAccount | null,
): string | null {
  const currentOwner = status.owner?.email
  const targetOwner = account?.email
  const sameOrigin = status.registration.directoryUrl === request.directoryUrl
  const differentOwner = !!currentOwner && !!targetOwner && currentOwner.toLowerCase() !== targetOwner.toLowerCase()
  if (sameOrigin && !differentOwner) return null
  return currentOwner
    ? `This computer is already registered to ${currentOwner}. Remove it in Settings → Hosts before linking to ${targetOwner ?? 'another account'}.`
    : 'This computer is already registered to another Solus Cloud account. Remove it in Settings → Hosts first.'
}

function phaseForStatus(status: LinkCodeStatus): LinkComputerPhase {
  if (status === 'checking' || status === 'expired' || status === 'used') return status
  return 'confirm'
}

export const linkComputerStore = new LinkComputerStore()
