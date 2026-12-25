import { SvelteMap } from 'svelte/reactivity'
import type { McpStartupIssue } from '@solus/contracts/agent-auth'
import { serverConnections } from '@solus/client-core/server-connections'

class StartupServers {
  readonly byHost = new SvelteMap<string, McpStartupIssue[]>()
  private requests = new Map<string, symbol>()

  get count() {
    let count = 0
    for (const serverId of this.byHost.keys()) count += this.countFor(serverId)
    return count
  }

  get firstHostWithIssues() {
    for (const serverId of this.byHost.keys()) if (this.countFor(serverId)) return serverId
    return null
  }

  countFor(serverId: string) {
    return this.issues(serverId).length
  }

  issues(serverId: string) {
    const all = this.byHost.get(serverId) ?? []
    const disabled = new Set(all.filter((issue) => issue.status === 'disabled').map(serverKey))
    const seen = new Set<string>()
    return all.filter((issue) => {
      const key = serverKey(issue)
      if (issue.status === 'disabled' || disabled.has(key) || seen.has(key)) return false
      seen.add(key)
      return true
    })
  }

  disabled(serverId: string) {
    const seen = new Set<string>()
    return (this.byHost.get(serverId) ?? []).filter((issue) => {
      const key = serverKey(issue)
      if (issue.status !== 'disabled' || seen.has(key)) return false
      seen.add(key)
      return true
    })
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
    const key = serverKey(issue)
    const matching = (this.byHost.get(serverId) ?? []).filter((entry) => entry.status === issue.status && serverKey(entry) === key)
    try {
      for (const entry of matching) await serverConnections.apiFor(serverId).mcpStartupToggle(entry)
    } finally {
      await this.load(serverId)
    }
  }
}

function serverKey(issue: McpStartupIssue) {
  return JSON.stringify([issue.target.provider, issue.target.server])
}

export const startupServers = new StartupServers()
