import { setTimeout } from 'node:timers/promises'
import type { CodexAppServerClient } from './codex-agent'

export type CodexReleaseUpdate = {
  version: string
  select(): Promise<void>
  progress(phase: 'waiting' | 'switching'): void
} & ({ inPlace: true } | { inPlace?: false; restore(): Promise<void> })

/** Switches a host installation without closing a process that still owns work. */
export class CodexProcessUpdate {
  private readonly lifetime = new AbortController()
  private readonly held = new Set<CodexAppServerClient>()
  private barrier: Promise<void> | null = null

  constructor(
    private readonly clients: () => CodexAppServerClient[],
    private readonly isBusy: (client: CodexAppServerClient) => boolean,
  ) {}

  hold(client: CodexAppServerClient): void {
    if (!this.barrier || !client.usesHostBinary) return
    this.held.add(client)
    client.pauseRequestsForUpdate(this.barrier)
  }

  isHolding(client: CodexAppServerClient): boolean { return this.held.has(client) }

  stop(): void { this.lifetime.abort() }

  async activate(update: CodexReleaseUpdate): Promise<void> {
    const signal = this.lifetime.signal
    signal.throwIfAborted()
    let clients = this.clients().filter((client) => client.usesHostBinary)
    if (clients.some(this.isBusy)) {
      update.progress('waiting')
      do {
        await setTimeout(250, undefined, { signal, ref: false })
        clients = this.clients().filter((client) => client.usesHostBinary)
      } while (clients.some(this.isBusy))
    }

    const running = clients.filter((client) => client.hasStarted)
    const barrier = Promise.withResolvers<void>()
    this.barrier = barrier.promise
    for (const client of clients) this.hold(client)
    try {
      update.progress('switching')
      if (update.inPlace) {
        // Windows keeps the running executable open. Stop these idle processes
        // before npm replaces the file and hold new requests until it is ready.
        try {
          checkOutcomes(await Promise.allSettled(running.map((client) => client.stopForUpdate())))
          signal.throwIfAborted()
          await update.select()
          await restartClients(running, update.version, signal)
          signal.throwIfAborted()
        } catch (error) {
          if (!signal.aborted) await restartClients(running, null, signal).catch(() => {})
          throw error
        }
        return
      }
      await update.select()
      try {
        signal.throwIfAborted()
        await restartClients(running, update.version, signal)
        signal.throwIfAborted()
      } catch (error) {
        await update.restore()
        if (!signal.aborted) await restartClients(running, null, signal)
        throw error
      }
    } finally {
      this.barrier = null
      for (const client of this.held) client.pauseRequestsForUpdate(null)
      this.held.clear()
      barrier.resolve()
    }
  }
}

async function restartClients(clients: CodexAppServerClient[], version: string | null, signal: AbortSignal): Promise<void> {
  checkOutcomes(await Promise.allSettled(clients.map((client) => client.restartForUpdate(version, signal))))
}

function checkOutcomes(outcomes: PromiseSettledResult<void>[]): void {
  for (const outcome of outcomes) {
    if (outcome.status === 'rejected') throw outcome.reason
  }
}
