import type { AgentAuthCommand, AgentAuthStartResult } from '@solus/contracts/agent-auth'
import { AGENT_LABELS } from '@solus/contracts/types'
import type { SeatProvider } from '@solus/contracts/seats'
import type { HostConnection } from '../hosts/host-connections'
import { Listeners } from '../../lib/listeners'


export type AgentAuthView =
  | { step: 'closed' }
  | { step: 'starting'; title: string }
  | {
      step: 'waiting'
      title: string
      label: string
      url: string
      userCode: string | null
      input: 'code' | 'redirect-url' | null
      submitted: boolean
      busy: boolean
      error: string | null
    }
  | { step: 'finished'; title: string; ok: boolean; message: string; url: string | null; provider?: SeatProvider }
  | { step: 'refused'; title: string; label: string; provider: SeatProvider }

type Flow = { kind: 'seat'; provider: SeatProvider } | { kind: 'agent'; flowId: string }

export interface AgentAuthDeps {
  connection: Pick<HostConnection, 'api' | 'events' | 'onReset'>
  notice(text: string, tone: 'info' | 'error'): void
}

export class AgentAuthFlow {
  readonly changes = new Listeners()
  view: AgentAuthView = { step: 'closed' }
  private flow: Flow | null = null
  private attempt = 0
  private readonly cleanups: Array<() => void> = []

  constructor(private readonly deps: AgentAuthDeps) {
    const { events } = deps.connection
    this.cleanups.push(events.subscribe('host.agentAuthFinished', (event) => {
      if (this.flow?.kind !== 'agent' || this.flow.flowId !== event.flowId) return
      this.finish(event.ok, event.message)
    }))
    this.cleanups.push(events.subscribe('host.seatChanged', (event) => {
      if (this.flow?.kind !== 'seat' || this.flow.provider !== event.provider || event.state === 'connecting') return
      if (event.state === 'connected') this.finish(true, `Signed in to ${providerName(event.provider)}.`)
      else this.finish(false, event.error ?? `${providerName(event.provider)} did not sign in.`)
    }))
    this.cleanups.push(deps.connection.onReset(() => { void this.recover() }))
  }

  snapshot = (): AgentAuthView => this.view

  async run(command: AgentAuthCommand, cwd: string): Promise<void> {
    if (command.kind === 'mcp-login' || command.kind === 'mcp-logout') {
      if (!command.server) {
        this.deps.notice(`Name a server: /mcp ${command.kind === 'mcp-login' ? 'login' : 'logout'} <server>`, 'info')
        return
      }
      if (command.kind === 'mcp-logout') {
        try {
          const result = await this.deps.connection.api.agentAuthSignOut({ kind: 'mcp', provider: command.provider, server: command.server, cwd })
          this.deps.notice(result.message, 'info')
        } catch (error) {
          this.deps.notice(`${command.server} was not signed out: ${errorText(error)}`, 'error')
        }
        return
      }
    }
    if (this.view.step === 'starting' || (command.kind === 'login' && this.flow?.kind === 'seat' && this.flow.provider === command.provider)) return
    await this.start(command, cwd)
  }

  private async start(command: AgentAuthCommand, cwd: string): Promise<void> {
    const attempt = ++this.attempt
    if (this.flow) await this.cancelLive()
    if (this.attempt !== attempt) return
    const label = signInLabel(command)
    const title = `Sign in to ${label}`
    this.set({ step: 'starting', title })
    try {
      if (command.kind === 'login') {
        const started = await this.deps.connection.api.seatConnectStart({ provider: command.provider })
        if (attempt !== this.attempt) return void this.deps.connection.api.seatConnectCancel({ provider: command.provider }).catch(() => undefined)
        this.flow = { kind: 'seat', provider: command.provider }
        this.set({ step: 'waiting', title, label, url: started.verificationUrl, userCode: started.userCode ?? null,
          input: started.requiresCodeInput ? started.input ?? 'code' : null, submitted: false, busy: false, error: null })
        return
      }
      const result: AgentAuthStartResult = await this.deps.connection.api.agentAuthStart(command.kind === 'design-login'
        ? { kind: 'claude-design' }
        : { kind: 'mcp', provider: command.provider, server: command.server ?? '', cwd })
      if (attempt !== this.attempt) {
        if (result.state === 'waiting') void this.deps.connection.api.agentAuthCancel({ flowId: result.flowId }).catch(() => undefined)
        return
      }
      if (result.state === 'waiting') {
        this.flow = { kind: 'agent', flowId: result.flowId }
        this.set({ step: 'waiting', title, label, url: result.url, userCode: null, input: result.input, submitted: false, busy: false, error: null })
      } else {
        this.set({ step: 'finished', title, ok: true, message: result.message, url: result.state === 'external' ? result.url : null })
      }
    } catch (error) {
      if (attempt !== this.attempt) return
      const provider = command.kind === 'login' ? command.provider : undefined
      this.set({ step: 'finished', title, ok: false, message: errorText(error), url: null, provider })
    }
  }

  noteLoginRefused(provider: SeatProvider): void {
    if (this.view.step !== 'closed' && this.view.step !== 'finished') return
    const label = providerName(provider)
    this.set({ step: 'refused', title: `Sign in to ${label} again`, label, provider })
  }

  async submit(value: string): Promise<void> {
    const flow = this.flow
    const view = this.view
    if (!flow || view.step !== 'waiting' || view.busy || view.submitted || !value.trim()) return
    this.set({ ...view, busy: true, error: null })
    try {
      if (flow.kind === 'seat') await this.deps.connection.api.seatConnectSubmitCode({ provider: flow.provider, code: value.trim() })
      else await this.deps.connection.api.agentAuthSubmit({ flowId: flow.flowId, value: value.trim() })
      if (this.flow === flow && this.view.step === 'waiting') this.set({ ...this.view, busy: false, submitted: true })
    } catch (error) {
      if (this.flow === flow && this.view.step === 'waiting') this.set({ ...this.view, busy: false, error: errorText(error) })
    }
  }

  async cancel(): Promise<void> {
    const view = this.view
    if (view.step !== 'waiting') return this.dismiss()
    this.set({ ...view, busy: true, error: null })
    try {
      await this.stopOnHost()
      this.dismiss()
    } catch (error) {
      if (this.view.step === 'waiting') this.set({ ...this.view, busy: false, error: errorText(error) })
    }
  }

  dismiss(): void {
    this.attempt += 1
    this.flow = null
    this.set({ step: 'closed' })
  }

  close(): void {
    this.attempt += 1
    for (const cleanup of this.cleanups.splice(0)) cleanup()
    void this.cancelLive()
  }


  private async stopOnHost(): Promise<void> {
    const flow = this.flow
    if (!flow) return
    if (flow.kind === 'seat') await this.deps.connection.api.seatConnectCancel({ provider: flow.provider })
    else await this.deps.connection.api.agentAuthCancel({ flowId: flow.flowId })
    if (this.flow === flow) this.flow = null
  }

  private async cancelLive(): Promise<void> {
    await this.stopOnHost().catch(() => undefined)
    this.flow = null
  }

  private async recover(): Promise<void> {
    const flow = this.flow
    if (!flow) return
    if (flow.kind === 'agent') {
      this.finish(false, 'The connection to the host was reset. Run the command again.')
      return
    }
    try {
      const seat = (await this.deps.connection.api.seatList()).find((status) => status.provider === flow.provider)
      if (this.flow !== flow || !seat || seat.state === 'connecting') return
      if (seat.state === 'connected') this.finish(true, `Signed in to ${providerName(flow.provider)}.`)
      else this.finish(false, seat.error ?? `${providerName(flow.provider)} did not sign in.`)
    } catch {
    }
  }

  private finish(ok: boolean, message: string): void {
    const view = this.view
    const provider = !ok && this.flow?.kind === 'seat' ? this.flow.provider : undefined
    this.flow = null
    if (view.step === 'closed') return
    this.set({ step: 'finished', title: view.title, ok, message, url: null, provider })
  }

  private set(view: AgentAuthView): void {
    this.view = view
    this.changes.notify()
  }
}

function signInLabel(command: AgentAuthCommand): string {
  if (command.kind === 'login') return providerName(command.provider)
  return command.kind === 'design-login' ? 'Claude Design' : command.server ?? ''
}

function providerName(provider: SeatProvider): string {
  return AGENT_LABELS[provider]
}

function errorText(error: unknown): string {
  return error instanceof Error ? error.message : String(error)
}
