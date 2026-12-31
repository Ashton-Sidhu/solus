import type { UpstreamResourceLists } from './resource-lists'
import { StdioProcessState } from './stdio-process'
import type { ServerFacts, UpstreamPrompt, UpstreamTool } from './upstream-session'

export class KnownServer {
  facts: ServerFacts | null = null
  resources: UpstreamResourceLists | null = null
  toolChanges = 0
  readonly process: StdioProcessState
  private toolListing: Promise<UpstreamTool[]> | null = null
  private promptListing: Promise<UpstreamPrompt[]> | null = null

  constructor(readonly integrationId: string, now: () => number) {
    this.process = new StdioProcessState(now)
  }

  toolsWhileUnexpired(now: number): UpstreamTool[] | null {
    return this.facts && unexpired(this.facts.expiresAt, now) ? this.facts.tools : null
  }

  get stale(): boolean {
    return !!this.facts?.stale
  }

  toolsWhileFresh(now: number): UpstreamTool[] | null {
    return this.stale ? null : this.toolsWhileUnexpired(now)
  }

  promptsWhileFresh(now: number): UpstreamPrompt[] | null {
    const listed = this.facts?.prompts
    return listed && !this.stale && unexpired(listed.expiresAt, now) ? listed.prompts : null
  }

  resourcesWhileFresh(now: number): UpstreamResourceLists | null {
    return this.resources && unexpired(this.resources.expiresAt, now) ? this.resources : null
  }

  listTools(read: () => Promise<UpstreamTool[]>): Promise<UpstreamTool[]> {
    if (this.toolListing) return this.toolListing
    const listing = read().finally(() => { if (this.toolListing === listing) this.toolListing = null })
    this.toolListing = listing
    return listing
  }

  toolsChanged(): void {
    this.toolChanges++
    this.facts = null
    this.toolListing = null
  }

  listPrompts(read: () => Promise<UpstreamPrompt[]>): Promise<UpstreamPrompt[]> {
    this.promptListing ??= read().finally(() => { this.promptListing = null })
    return this.promptListing
  }

  markStale(): void {
    if (this.facts) this.facts.stale = true
  }
}

function unexpired(expiresAt: number | null, now: number): boolean {
  return expiresAt === null || now < expiresAt
}
