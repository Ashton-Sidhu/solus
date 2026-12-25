import { isAbsolute } from 'node:path'
import { isStopReason, type AcpV2State, type AcpV2SubagentUpdate } from './acp-v2-protocol'
import { stopMessage, type AcpSessionUpdate } from './acp-protocol'
import { AcpV2Updates } from './acp-v2-updates'

export interface AcpChildEnd {
  failed: boolean
  notice: string | null
}

export interface AcpChildSession {
  readonly id: string
  readonly parentId: string
  title: string | null
  description: string | null
  cwd: string | null
  canCancel: boolean
  activity: 'unset' | 'inferred' | 'working' | 'ended'
  end: AcpChildEnd | null
  readonly updates: AcpV2Updates
}

export type AcpChildStep =
  | { kind: 'changed'; child: AcpChildSession }
  | { kind: 'delegated'; child: AcpChildSession; launchId: string; prompt: string }
  | { kind: 'update'; child: AcpChildSession; update: AcpSessionUpdate }

const COMPLETED: AcpChildEnd = { failed: false, notice: null }

function endOf(state: AcpV2State): AcpChildEnd {
  if (state.state === 'unknown') return { failed: true, notice: 'The agent can no longer see the state of this subagent.' }
  if (state.stopReason === 'error') return { failed: true, notice: state.error?.message || 'The subagent failed.' }
  if (state.stopReason === 'cancelled') return { failed: true, notice: 'The subagent was stopped.' }
  const notice = isStopReason(state.stopReason) ? stopMessage(state.stopReason) : null
  return notice ? { failed: true, notice } : COMPLETED
}

export class AcpChildSessions {
  private readonly children = new Map<string, AcpChildSession>()

  get(sessionId: string): AcpChildSession | undefined {
    return this.children.get(sessionId)
  }

  announce(outerSessionId: string, rootId: string, update: AcpV2SubagentUpdate): AcpChildSession | null {
    const id = update.sessionId
    const known = this.children.get(id)
    if (id === rootId || id === outerSessionId || (known && known.parentId !== outerSessionId)) return null
    const child: AcpChildSession = known ?? {
      id, parentId: outerSessionId, title: null, description: null, cwd: null, canCancel: false, activity: 'unset', end: null, updates: new AcpV2Updates(),
    }
    this.children.set(id, child)
    if (update.title !== undefined) child.title = update.title
    if (update.description !== undefined) child.description = update.description
    if (update.cwd !== undefined) child.cwd = update.cwd && isAbsolute(update.cwd) ? update.cwd : null
    if (update.capabilities !== undefined) child.canCancel = !!update.capabilities?.cancel
    if (update.state === null) child.activity = 'unset'
    else if (update.state) this.report(child, update.state)
    return child
  }

  report(child: AcpChildSession, state: AcpV2State): void {
    if (state.state === 'running' || state.state === 'requires_action') {
      child.activity = 'working'
      child.end = null
    } else if (child.activity !== 'ended' && (state.state === 'idle' || state.state === 'unknown')) {
      child.activity = 'ended'
      child.end = endOf(state)
    }
  }

  infer(child: AcpChildSession): void {
    if (child.activity === 'unset') child.activity = 'inferred'
  }

  replied(child: AcpChildSession): void {
    if (child.activity !== 'inferred') return
    child.activity = 'unset'
    child.end = COMPLETED
  }

  topOf(child: AcpChildSession): AcpChildSession {
    let top = child
    for (let parent = this.children.get(top.parentId); parent; parent = this.children.get(top.parentId)) top = parent
    return top
  }

  isBusy(child: AcpChildSession): boolean {
    if (child.activity === 'working' || child.activity === 'inferred') return true
    for (const other of this.children.values()) if (other.parentId === child.id && this.isBusy(other)) return true
    return false
  }

  cwdOf(child: AcpChildSession): string | null {
    for (let current: AcpChildSession | undefined = child; current; current = this.children.get(current.parentId)) if (current.cwd) return current.cwd
    return null
  }

  working(): AcpChildSession[] {
    return Array.from(this.children.values()).filter(({ activity }) => activity === 'working')
  }

  clear(): void {
    this.children.clear()
  }
}
