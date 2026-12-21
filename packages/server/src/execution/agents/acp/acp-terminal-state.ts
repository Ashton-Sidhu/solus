import { z } from 'zod'
import { promptUsageSchema, type sessionNotificationSchema } from './acp-protocol'
import type { NormalizedEvent } from '@solus/contracts/types'

const updateSchema = z.discriminatedUnion('sessionUpdate', [
  z.object({
    sessionUpdate: z.literal('state_update'),
    state: z.string(),
    stopReason: z.string().nullish(),
    usage: promptUsageSchema.nullish().catch(null),
    background: z.array(z.object({ type: z.string(), terminalId: z.string().optional() })).nullish().catch(null),
  }),
  z.object({
    sessionUpdate: z.literal('terminal_update'),
    terminalId: z.string(),
    command: z.string().nullish(),
    exitStatus: z.object({ exitCode: z.number().nullish(), signal: z.string().nullish() }).nullish(),
  }),
])

type Update = z.infer<typeof updateSchema>
type Emit = (event: NormalizedEvent) => void

export class AcpTerminalState {
  private readonly commands = new Map<string, string>()
  private readonly exited = new Set<string>()
  private readonly visible = new Map<string, string>()
  private readonly setup = new Map<string, Update[]>()
  private otherWork = false
  foreground = false
  private listed = new Set<string>()
  private sessionId?: string
  private emit?: Emit

  get hasCommands(): boolean {
    return this.visible.size > 0
  }

  get pending(): boolean {
    return this.otherWork || this.hasCommands
  }

  bind(sessionId: string, emit: Emit): void {
    if (this.emit) return
    this.sessionId = sessionId
    for (const update of this.setup.get(sessionId) ?? []) this.apply(update)
    this.setup.clear()
    this.emit = emit
    for (const id of this.listed) this.show(id)
  }

  receive(sessionId: string, raw: z.infer<typeof sessionNotificationSchema>['update']): Update | undefined {
    if (this.sessionId && sessionId !== this.sessionId) return
    const result = updateSchema.safeParse(raw)
    if (!result.success) return
    if (!this.emit) {
      const updates = this.setup.get(sessionId) ?? []
      updates.push(result.data)
      this.setup.set(sessionId, updates)
      return
    }
    this.apply(result.data)
    return result.data
  }

  private apply(update: Update): void {
    if (update.sessionUpdate === 'state_update') {
      this.foreground = update.state === 'running' || update.state === 'requires_action'
      if (!update.background) return
      this.otherWork = update.background.some(item => item.type === 'tool_call' || item.type === 'subagent')
      this.listed = new Set(update.background.flatMap(item => item.type === 'terminal' && item.terminalId?.trim() ? [item.terminalId] : []))
      for (const id of this.visible.keys()) if (!this.listed.has(id)) this.finish(id, 'completed')
      for (const id of this.listed) this.show(id)
      return
    }
    const { terminalId, command, exitStatus } = update
    if (command !== undefined) {
      if (command?.trim()) this.commands.set(terminalId, command.trim())
      else this.commands.delete(terminalId)
    }
    if (exitStatus) {
      this.commands.delete(terminalId)
      this.exited.add(terminalId)
      this.finish(terminalId, exitStatus.signal || exitStatus.exitCode ? 'failed' : 'completed')
    } else {
      if (exitStatus === null) this.exited.delete(terminalId)
      if (this.listed.has(terminalId)) this.show(terminalId)
    }
  }

  private show(id: string): void {
    if (!this.emit || this.exited.has(id)) return
    const description = this.commands.get(id) ?? 'Background command'
    if (this.visible.get(id) === description) return
    this.visible.set(id, description)
    this.emit({ type: 'background_task_started', taskId: `acp:${this.sessionId}:${id}`, kind: 'command', description, awaitable: true })
  }

  private finish(id: string, status: 'completed' | 'failed' | 'stopped'): void {
    if (this.visible.delete(id)) this.emit?.({ type: 'background_task_settled', taskId: `acp:${this.sessionId}:${id}`, status })
  }

  close(): void {
    for (const id of this.visible.keys()) this.finish(id, 'stopped')
    this.setup.clear()
    this.commands.clear()
    this.exited.clear()
    this.otherWork = false
    this.foreground = false
    this.listed.clear()
    this.emit = undefined
  }
}
