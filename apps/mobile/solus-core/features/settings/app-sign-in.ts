import { normalizeCheckCode } from '@solus/contracts/add-machine'
import type { AppSignInRequest } from '@solus/contracts/host-api'
import { parseAppSignInLink } from '@solus/contracts/outside-apps'
import { Listeners } from '../../lib/listeners'
import type { HostConnection } from '../hosts/host-connections'
import { appAccessLabel } from './outside-app-setup'


export type AppSignInDecision = 'approve' | 'deny'

export type AppSignInState =
  | { kind: 'closed' }
  | { kind: 'finding-host' }
  | { kind: 'no-host' }
  | { kind: 'entering-code'; hostId: string; error: string | null }
  | { kind: 'loading'; hostId: string }
  | { kind: 'read-failed'; hostId: string; message: string }
  | { kind: 'open'; hostId: string; request: AppSignInRequest; deciding: AppSignInDecision | null; error: string | null }
  | { kind: 'decided'; hostId: string; request: AppSignInRequest; decision: AppSignInDecision }

export interface AppSignInHost {
  hostId: string
  installationId: string
}

export interface AppSignInsDeps {
  hosts: () => readonly AppSignInHost[]
  hostsSettled: () => boolean
  onHostsChange: (listener: () => void) => () => void
  connectionFor: (hostId: string) => HostConnection | null
}

type Lookup = { requestId: string } | { checkCode: string }

const CLOSED: AppSignInState = { kind: 'closed' }
const UNREACHABLE = 'This host cannot be reached now.'
const CODE_FORMAT = 'Type the code as it shows on the sign-in page, for example ABCD-2345.'

export class AppSignIns {
  readonly changes = new Listeners()
  private current: AppSignInState = CLOSED
  private flow = 0
  private lookup: Lookup | null = null
  private stopWaiting: (() => void) | null = null

  constructor(private readonly deps: AppSignInsDeps) {}

  get state(): AppSignInState {
    return this.current
  }

  openLink(link: string): boolean {
    const target = appSignInLinkOf(link)
    if (!target) return false
    const flow = this.start()
    const find = () => {
      if (flow !== this.flow) return
      const hostId = hostForInstallation(this.deps.hosts(), target.hostId)
      if (hostId) {
        this.stopWaitingForHosts()
        void this.read(flow, hostId, { requestId: target.requestId })
      } else if (this.deps.hostsSettled()) {
        this.stopWaitingForHosts()
        this.set({ kind: 'no-host' })
      } else if (!this.stopWaiting) {
        this.set({ kind: 'finding-host' })
        this.stopWaiting = this.deps.onHostsChange(find)
      }
    }
    find()
    return true
  }

  enterCode(hostId: string): void {
    this.start()
    this.set({ kind: 'entering-code', hostId, error: null })
  }

  submitCode(code: string): void {
    const state = this.current
    if (state.kind !== 'entering-code') return
    const checkCode = normalizeCheckCode(code)
    if (!checkCode) {
      this.set({ ...state, error: CODE_FORMAT })
      return
    }
    void this.read(this.flow, state.hostId, { checkCode })
  }

  retry(): void {
    const state = this.current
    if (state.kind !== 'read-failed' || !this.lookup) return
    void this.read(this.flow, state.hostId, this.lookup)
  }

  async decide(decision: AppSignInDecision): Promise<void> {
    const state = this.current
    if (state.kind !== 'open' || state.deciding) return
    const flow = this.flow
    const connection = this.deps.connectionFor(state.hostId)
    if (!connection) {
      this.set({ ...state, error: UNREACHABLE })
      return
    }
    this.set({ ...state, deciding: decision, error: null })
    try {
      await connection.api.connectionsDecideAppSignIn({ requestId: state.request.requestId, decision })
      if (flow === this.flow) this.set({ kind: 'decided', hostId: state.hostId, request: state.request, decision })
    } catch (error) {
      if (flow === this.flow) this.set({ ...state, deciding: null, error: error instanceof Error ? error.message : String(error) })
    }
  }

  close(): void {
    this.start()
    this.set(CLOSED)
  }

  private async read(flow: number, hostId: string, lookup: Lookup): Promise<void> {
    this.lookup = lookup
    const connection = this.deps.connectionFor(hostId)
    if (!connection) {
      this.set({ kind: 'read-failed', hostId, message: UNREACHABLE })
      return
    }
    this.set({ kind: 'loading', hostId })
    try {
      const request = await connection.api.connectionsReadAppSignIn(lookup)
      if (flow === this.flow) this.set({ kind: 'open', hostId, request, deciding: null, error: null })
    } catch (error) {
      if (flow === this.flow) this.set({ kind: 'read-failed', hostId, message: error instanceof Error ? error.message : String(error) })
    }
  }

  private start(): number {
    this.stopWaitingForHosts()
    this.lookup = null
    this.flow += 1
    return this.flow
  }

  private stopWaitingForHosts(): void {
    this.stopWaiting?.()
    this.stopWaiting = null
  }

  private set(state: AppSignInState): void {
    this.current = state
    this.changes.notify()
  }
}

export function appSignInLinkOf(link: string): { hostId: string; requestId: string } | null {
  return parseAppSignInLink(link.replace(/^solus-(?:dev|preview):/i, 'solus:'))
}

export function hostForInstallation(hosts: readonly AppSignInHost[], installationId: string): string | null {
  return (hosts.find((host) => host.installationId === installationId) ?? hosts.find((host) => host.hostId === installationId))?.hostId ?? null
}

export function appSignInTimeLeft(expiresAt: number, now: number): string | null {
  const seconds = Math.ceil((expiresAt - now) / 1000)
  if (seconds <= 0) return null
  return seconds < 60 ? 'Less than a minute' : `${Math.floor(seconds / 60)} min`
}

const APP_SIGN_IN_WARNING = 'Only approve a sign-in you just started.'

export function appSignInSummary(request: Pick<AppSignInRequest, 'appName'>, hostName: string) {
  return {
    title: `Approve ${request.appName}?`,
    line: `${request.appName} will use ${hostName} as you. ${APP_SIGN_IN_WARNING}`,
  }
}

export function appSignInFacts(request: AppSignInRequest, now: number): { label: string; value: string }[] {
  return [
    { label: 'Access goes to', value: request.redirectPlace },
    { label: 'It can', value: appAccessLabel(request.access) },
    { label: 'Time left', value: appSignInTimeLeft(request.expiresAt, now) ?? 'Expired' },
  ]
}

export const ON_THIS_COMPUTER_NOTE = 'The app is on the computer that opened the sign-in page.'

export const NO_HOST_MESSAGE = 'This sign-in is for a host this phone is not connected to.'

export function appSignInDoneMessage(state: Extract<AppSignInState, { kind: 'decided' }>): string {
  return state.decision === 'approve'
    ? `Approved. Go back to ${state.request.appName}.`
    : `Denied. ${state.request.appName} has no access.`
}
