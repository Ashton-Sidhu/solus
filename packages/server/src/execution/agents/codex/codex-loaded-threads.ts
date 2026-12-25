import { createHash } from 'node:crypto'
import { advertisedInputSchema, type AgentTool } from '../tools/agent-tool'
import type { AgentRunRequest } from '../agent-runner'
import { isProjectApprovalTool } from './codex-solus-tools'
import type { CodexAppServerClient } from './codex-agent'
import type { JsonRpcNotification } from './codex-protocol'


const CLOSE_WAIT_MS = 10_000
const RUN_ENVIRONMENT = 'run-environment:'

export function codexToolsDigest(tools: readonly AgentTool[], integrationInstructions: AgentRunRequest['integrationInstructions'], cliSkipConfig: Readonly<Record<string, false>>, approvalTools?: ReadonlySet<string>): string {
  if (tools.length === 0) return ''
  const listed = tools
    .map((tool) => [tool.name, tool.description, advertisedInputSchema(tool), tool.alwaysLoad === true, isProjectApprovalTool(tool, approvalTools)])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  const skips = Object.keys(cliSkipConfig).sort().map((key) => [key, cliSkipConfig[key]])
  return createHash('sha256').update(JSON.stringify([listed, integrationInstructions ?? null, skips])).digest('hex').slice(0, 16)
}

export function withEnvironmentDigest(toolsDigest: string, environment: AgentRunRequest['environment']): string {
  const entries = Object.entries(environment ?? {}).sort(([a], [b]) => a.localeCompare(b))
  if (entries.length === 0) return toolsDigest
  return `${RUN_ENVIRONMENT}${createHash('sha256').update(JSON.stringify([toolsDigest, entries])).digest('hex').slice(0, 16)}`
}

export function hasRunEnvironment(digest: string | null | undefined): boolean {
  return !!digest?.startsWith(RUN_ENVIRONMENT)
}

export class CodexLoadedThreads {
  private readonly loaded = new Map<CodexAppServerClient, Map<string, string | null>>()

  digestOf(client: CodexAppServerClient, threadId: string): string | null | undefined {
    return this.loaded.get(client)?.get(threadId)
  }

  loadedWith(client: CodexAppServerClient, threadId: string, digest: string | null): void {
    let threads = this.loaded.get(client)
    if (!threads) {
      threads = new Map()
      this.loaded.set(client, threads)
    }
    threads.set(threadId, digest)
  }

  loadedUnknown(client: CodexAppServerClient, threadId: string): void {
    if (this.digestOf(client, threadId) === undefined) this.loadedWith(client, threadId, null)
  }

  unloaded(client: CodexAppServerClient, threadId: string): void {
    const threads = this.loaded.get(client)
    threads?.delete(threadId)
    if (threads?.size === 0) this.loaded.delete(client)
  }

  clientGone(client: CodexAppServerClient): void {
    this.loaded.delete(client)
  }
}

export async function unloadThread(client: CodexAppServerClient, threadId: string, closeWaitMs = CLOSE_WAIT_MS): Promise<boolean> {
  let onClosed: (message: JsonRpcNotification) => void = () => {}
  const closed = new Promise<boolean>((resolve) => {
    const timer = setTimeout(() => resolve(false), closeWaitMs)
    timer.unref?.()
    onClosed = (message) => {
      if (message.method !== 'thread/closed' || message.params.threadId !== threadId) return
      clearTimeout(timer)
      resolve(true)
    }
    client.on('notification', onClosed)
  })
  try {
    const { status } = await client.request('thread/unsubscribe', { threadId })
    if (status === 'notLoaded') return true
    return await closed
  } finally {
    client.off('notification', onClosed)
  }
}
