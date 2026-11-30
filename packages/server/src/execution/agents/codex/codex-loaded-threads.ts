import { createHash } from 'node:crypto'
import { advertisedInputSchema, type AgentTool } from '../tools/agent-tool'
import type { AgentRunRequest } from '../agent-runner'
import type { CodexAppServerClient } from './codex-agent'
import type { JsonRpcNotification } from './codex-protocol'

/**
 * What Codex keeps of a loaded thread's Solus tools (docs/plans/project-mcp-servers.md).
 * Codex reads a thread's MCP servers, their tool lists, and its developer
 * instructions when it loads the thread. A `thread/resume` of a loaded thread
 * only rejoins it, so a new config does not reach it. So each loaded thread
 * keeps the digest of the tools it loaded with; a turn with a different digest
 * unloads the thread first, and its resume loads it again with the new tools.
 * Antigravity reopens its session by the same rule (`acp-backend.ts`).
 */

/** How long an unload waits for `thread/closed`; Codex closes at once with `thread_unload_delay_secs = 0`. */
const CLOSE_WAIT_MS = 10_000

/**
 * The digest of what Codex freezes at a load: each Solus tool as `tools/list`
 * gives it (name, description, schema, and whether it is on `solus-direct`),
 * the MCP servers' instructions in the developer instructions, and the CLI
 * copies that the thread config turns off. Empty for a run with no Solus tools.
 */
export function codexToolsDigest(tools: readonly AgentTool[], integrationInstructions: AgentRunRequest['integrationInstructions'], cliSkipConfig: Readonly<Record<string, false>>): string {
  if (tools.length === 0) return ''
  const listed = tools
    .map((tool) => [tool.name, tool.description, advertisedInputSchema(tool), tool.alwaysLoad === true])
    .sort((a, b) => String(a[0]).localeCompare(String(b[0])))
  const skips = Object.keys(cliSkipConfig).sort().map((key) => [key, cliSkipConfig[key]])
  return createHash('sha256').update(JSON.stringify([listed, integrationInstructions ?? null, skips])).digest('hex').slice(0, 16)
}

/**
 * The digest each loaded thread has, per app-server. `null`: Codex loaded the
 * thread with no tool config (a history read, a compaction), so its tools are
 * not known. Absent: the thread is not loaded, as far as Solus knows.
 */
export class CodexLoadedThreads {
  private readonly loaded = new Map<CodexAppServerClient, Map<string, string | null>>()

  digestOf(client: CodexAppServerClient, threadId: string): string | null | undefined {
    return this.loaded.get(client)?.get(threadId)
  }

  /** A load that Solus saw: a start, a fork, or a resume of a thread that was not loaded. */
  loadedWith(client: CodexAppServerClient, threadId: string, digest: string | null): void {
    let threads = this.loaded.get(client)
    if (!threads) {
      threads = new Map()
      this.loaded.set(client, threads)
    }
    threads.set(threadId, digest)
  }

  /** A load whose tools Solus does not know, unless it already knows the thread is loaded. */
  loadedUnknown(client: CodexAppServerClient, threadId: string): void {
    if (this.digestOf(client, threadId) === undefined) this.loadedWith(client, threadId, null)
  }

  unloaded(client: CodexAppServerClient, threadId: string): void {
    const threads = this.loaded.get(client)
    threads?.delete(threadId)
    if (threads?.size === 0) this.loaded.delete(client)
  }

  /** The app-server exited: none of its threads is loaded. */
  clientGone(client: CodexAppServerClient): void {
    this.loaded.delete(client)
  }
}

/**
 * Unloads a thread and waits until Codex closed it, so the next `thread/resume`
 * loads it from its rollout with the new config. Codex refuses a resume while
 * a thread closes. False when the thread did not close in time.
 */
export async function unloadThread(client: CodexAppServerClient, threadId: string, closeWaitMs = CLOSE_WAIT_MS): Promise<boolean> {
  let onClosed: (message: JsonRpcNotification) => void = () => {}
  // The listener is on before the request, so a close that comes with the answer is not missed.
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
