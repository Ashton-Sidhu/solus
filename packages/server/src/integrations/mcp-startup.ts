import { existsSync, readFileSync, renameSync, writeFileSync } from 'node:fs'
import { join } from 'node:path'
import { createLogger } from '../logger'
import { z } from 'zod'
import { agentAuthMcpTargetSchema, type AgentAuthMcpTarget, type McpStartupIssue } from '@solus/contracts/agent-auth'

const saved = z.array(z.tuple([z.string(), agentAuthMcpTargetSchema]))

export class McpStartup {
  private entries = new Map<string, { owner: string; issue: McpStartupIssue }>()
  private file?: string
  private changed?: () => void

  install(directory: string, changed: () => void) {
    this.file = join(directory, 'disabled-mcp.json')
    this.changed = changed
    if (!existsSync(this.file)) return
    try {
      for (const [owner, target] of saved.parse(JSON.parse(readFileSync(this.file, 'utf8')))) {
        this.entries.set(key(owner, target), { owner, issue: { target, status: 'disabled' } })
      }
    } catch {
      createLogger('integrations', 'mcp-startup.ts').warn('disabled_mcp_read_failed', {})
      this.file = undefined
    }
  }

  list(owner: string) {
    return Array.from(this.entries.values()).filter(entry => entry.owner === owner).map(entry => entry.issue)
  }

  change(owner: string, issue: McpStartupIssue, disabled: boolean) {
    if (this.changed && !this.file) throw new Error('Could not read disabled-mcp.json on this host.')
    const id = key(owner, issue.target)
    const current = this.entries.get(id)
    if (!current || current.issue.status !== issue.status) throw new Error('The server status changed. Refresh Settings.')
    const next = new Map(this.entries)
    if (disabled) next.set(id, { owner, issue: { target: current.issue.target, status: 'disabled' } })
    else next.delete(id)
    if (this.file) {
      const rows = Array.from(next.values()).filter(row => row.issue.status === 'disabled').map(row => [row.owner, row.issue.target])
      writeFileSync(this.file + '.tmp', JSON.stringify(rows), { mode: 0o600 })
      renameSync(this.file + '.tmp', this.file)
    }
    this.entries = next
    this.changed?.()
  }

  run(owner: string, provider: 'codex' | 'claude-code', cwd: string) {
    return {
      disabled: () => this.list(owner).filter(({ target, status }) => status === 'disabled' && target.provider === provider && target.cwd === cwd).map(({ target }) => target.server),
      report: (server: string, status: 'ready' | 'failed' | 'needs-auth') => {
        const parsed = agentAuthMcpTargetSchema.safeParse({ kind: 'mcp', provider, cwd, server })
        if (!parsed.success || parsed.data.server !== server) return
        const target = parsed.data
        const id = key(owner, target)
        const previous = this.entries.get(id)?.issue.status
        if (previous === 'disabled' || previous === status) return
        if (status === 'ready') {
          if (!this.entries.delete(id)) return
        } else this.entries.set(id, { owner, issue: { target, status } })
        this.changed?.()
      },
    }
  }
}

function key(owner: string, target: AgentAuthMcpTarget) {
  return JSON.stringify([owner, target.provider, target.cwd, target.server])
}

export const mcpStartup = new McpStartup()
