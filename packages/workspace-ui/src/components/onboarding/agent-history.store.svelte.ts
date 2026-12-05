import type { AgentHistoryProject } from '@solus/contracts/agent-history'
import { serverConnections } from '@solus/client-core/server-connections'

class AgentHistoryStore {
  serverId = $state<string | null>(null)
  projects = $state<AgentHistoryProject[] | null>(null)
  error = $state<string | null>(null)
  isLoading = $state(false)

  get hasAnswered(): boolean {
    return this.projects !== null || this.error !== null
  }

  async load(serverId: string): Promise<void> {
    if (!serverId) return
    if (this.serverId !== serverId) {
      this.serverId = serverId
      this.projects = null
      this.error = null
    }
    this.isLoading = true
    try {
      const projects = await serverConnections.apiFor(serverId).agentHistoryProjects()
      if (this.serverId !== serverId) return
      this.projects = projects
      this.error = null
    } catch (error) {
      if (this.serverId !== serverId) return
      this.error = error instanceof Error ? error.message : String(error)
    } finally {
      if (this.serverId === serverId) this.isLoading = false
    }
  }
}

export const agentHistoryStore = new AgentHistoryStore()
