import type { Integration, IntegrationConnection, IntegrationFacts } from '@solus/contracts/integration-types'
import { commandProcessStatus, type CommandProcessActionKind, type CommandProcessStatus } from '@solus/contracts/integrations/command-server'
import type { HostApi } from './host-api'

export type CommandProcessApi = Pick<HostApi, 'integrationFacts' | 'integrationProcessStart' | 'integrationProcessStop'>

export interface CommandProcessesDeps {
  api(): CommandProcessApi | null
  facts: Map<string, IntegrationFacts>
  starting: Set<string>
  errors: Map<string, string>
  onChange?(): void
  onFacts?(integrationId: string, facts: IntegrationFacts): void
  onStarted?(integrationId: string): void
}

export class CommandProcesses {
  private readonly reads = new Map<string, number>()

  constructor(private readonly deps: CommandProcessesDeps) {}

  factsOf(integrationId: string): IntegrationFacts | undefined {
    return this.deps.facts.get(integrationId)
  }

  errorOf(integrationId: string): string | undefined {
    return this.deps.errors.get(integrationId)
  }

  isStarting(integrationId: string): boolean {
    return this.deps.starting.has(integrationId)
  }

  isNotRunning(integration: Integration): boolean {
    return this.deps.facts.get(integration.id)?.reachable === 'not-running'
  }

  statusOf(integration: Integration, connection: IntegrationConnection | null | undefined, mayRunCommands: boolean): CommandProcessStatus | null {
    if (integration.kind !== 'stdio') return null
    return commandProcessStatus({
      facts: this.deps.facts.get(integration.id),
      isStarting: this.deps.starting.has(integration.id),
      mayRunCommands,
      needsValues: integration.auth.kind === 'env' && connection?.status !== 'connected',
      idleStop: integration.idleStop,
    })
  }

  async load(integrationId: string): Promise<void> {
    const api = this.deps.api()
    if (!api) return
    const read = this.nextRead(integrationId)
    try {
      const facts = await api.integrationFacts({ id: integrationId })
      if (this.reads.get(integrationId) === read) this.put(integrationId, facts)
    } catch {
    }
  }

  async start(integrationId: string, recheck = false): Promise<boolean> {
    const api = this.deps.api()
    if (!api || this.deps.starting.has(integrationId)) return false
    this.deps.starting.add(integrationId)
    this.deps.errors.delete(integrationId)
    this.deps.onChange?.()
    try {
      const facts = await api.integrationProcessStart({ id: integrationId, recheck })
      this.nextRead(integrationId)
      this.put(integrationId, facts)
      this.deps.onStarted?.(integrationId)
      return true
    } catch (cause) {
      this.fail(integrationId, cause, 'The command did not start.')
      void this.load(integrationId)
      return false
    } finally {
      this.deps.starting.delete(integrationId)
      this.deps.onChange?.()
    }
  }

  async stop(integrationId: string): Promise<boolean> {
    const api = this.deps.api()
    if (!api) return false
    this.deps.errors.delete(integrationId)
    this.deps.onChange?.()
    try {
      await api.integrationProcessStop({ id: integrationId })
    } catch (cause) {
      this.fail(integrationId, cause, 'Could not stop the command.')
      return false
    }
    await this.load(integrationId)
    return true
  }

  run(integrationId: string, kind: CommandProcessActionKind): Promise<boolean> {
    return kind === 'stop' || kind === 'cancel' ? this.stop(integrationId) : this.start(integrationId, kind === 'test-again')
  }

  forget(integrationId: string): void {
    this.nextRead(integrationId)
    this.deps.facts.delete(integrationId)
    this.deps.errors.delete(integrationId)
    this.deps.onChange?.()
  }

  private put(integrationId: string, facts: IntegrationFacts): void {
    this.deps.facts.set(integrationId, facts)
    this.deps.onFacts?.(integrationId, facts)
    this.deps.onChange?.()
  }

  private fail(integrationId: string, cause: unknown, fallback: string): void {
    const message = cause instanceof Error ? cause.message.trim() : ''
    this.deps.errors.set(integrationId, message || fallback)
    this.deps.onChange?.()
  }

  private nextRead(integrationId: string): number {
    const read = (this.reads.get(integrationId) ?? 0) + 1
    this.reads.set(integrationId, read)
    return read
  }
}
