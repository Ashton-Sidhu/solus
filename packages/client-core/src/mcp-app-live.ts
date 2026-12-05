import type { McpAppLiveDocument, McpAppLiveRequest } from '@solus/contracts/mcp-apps'
import type { HostApi } from './host-api'
import type { McpAppLiveCall } from './mcp-app-host'

const KEPT_ANSWERS = 64

export class McpAppLiveCards {
  private readonly answers = new Map<string, Promise<McpAppLiveDocument | null>>()
  private readonly holders = new Map<string, Set<(activityId: string) => void>>()
  private readonly listeners = new Set<() => void>()

  constructor(private readonly api: Pick<HostApi, 'mcpAppLiveRead'>) {}

  document(request: McpAppLiveRequest): Promise<McpAppLiveDocument | null> {
    const key = `${request.sessionId}\0${request.toolName}`
    const kept = this.answers.get(key)
    if (kept) return kept
    const answer = this.api.mcpAppLiveRead(request).catch(() => {
      this.answers.delete(key)
      return null
    })
    this.answers.set(key, answer)
    for (const oldest of this.answers.keys()) {
      if (this.answers.size <= KEPT_ANSWERS) break
      this.answers.delete(oldest)
    }
    return answer
  }

  hold(sessionId: string, toolUseId: string, adopt: (activityId: string) => void): () => void {
    const key = callKey(sessionId, toolUseId)
    let holders = this.holders.get(key)
    if (!holders) {
      holders = new Set()
      this.holders.set(key, holders)
    }
    holders.add(adopt)
    this.changed()
    return () => {
      holders.delete(adopt)
      if (!holders.size) this.holders.delete(key)
      this.changed()
    }
  }

  isHeld(sessionId: string, toolUseId: string | undefined): boolean {
    return toolUseId !== undefined && this.holders.has(callKey(sessionId, toolUseId))
  }

  handOver(sessionId: string, toolUseId: string, activityId: string): void {
    for (const adopt of this.holders.get(callKey(sessionId, toolUseId)) ?? []) adopt(activityId)
  }

  subscribe(listener: () => void): () => void {
    this.listeners.add(listener)
    return () => this.listeners.delete(listener)
  }

  private changed(): void {
    for (const listener of this.listeners) listener()
  }
}

function callKey(sessionId: string, toolUseId: string): string {
  return `${sessionId}\0${toolUseId}`
}

const cards = new WeakMap<HostApi, McpAppLiveCards>()

export function mcpAppLiveFor(api: HostApi): McpAppLiveCards {
  let live = cards.get(api)
  if (!live) {
    live = new McpAppLiveCards(api)
    cards.set(api, live)
  }
  return live
}

export function mcpAppLiveCall(
  tool: { input: string | null | undefined; status: 'running' | 'completed' | 'error' | undefined },
  isStopped: boolean,
  isVisible: boolean,
): McpAppLiveCall | null {
  const input = tool.input ?? ''
  if (tool.status === 'completed') return { input, end: 'completed' }
  if (isStopped) return { input, end: 'stopped' }
  if (tool.status === 'error') return { input, end: 'failed' }
  return isVisible ? { input, end: null } : null
}
