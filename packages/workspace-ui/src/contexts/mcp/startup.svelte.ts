import { SvelteMap } from 'svelte/reactivity'
import type { McpStartupIssue } from '@solus/contracts/agent-auth'
import { serverConnections } from '@solus/client-core/server-connections'

class StartupServers {
  readonly byHost = new SvelteMap<string, McpStartupIssue[]>()
  private requests = new Map<string, symbol>()

  get count() {
    let count = 0
    for (const issues of this.byHost.values()) for (const issue of issues) if (issue.status !== 'disabled') count++
    return count
  }

  groups(kind: 'issues' | 'disabled') {
    const groups: [string, McpStartupIssue[]][] = []
    for (const [serverId, issues] of this.byHost) {
      const matching = issues.filter((issue) => (issue.status === 'disabled') === (kind === 'disabled'))
      if (matching.length) groups.push([serverId, matching])
    }
    return groups
  }

  forget(serverId: string) {
    this.requests.delete(serverId)
    this.byHost.delete(serverId)
  }

  async load(serverId: string) {
    const request = Symbol()
    this.requests.set(serverId, request)
    try {
      const issues = await serverConnections.apiFor(serverId).mcpStartupList()
      if (this.requests.get(serverId) !== request) return
      if (issues.length) this.byHost.set(serverId, issues)
      else this.byHost.delete(serverId)
    } catch {
      if (this.requests.get(serverId) === request) this.forget(serverId)
    }
  }

  async toggle(serverId: string, issue: McpStartupIssue) {
    await serverConnections.apiFor(serverId).mcpStartupToggle(issue)
    await this.load(serverId)
  }
}

export const startupServers = new StartupServers()
