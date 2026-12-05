import type { ContextUsageCategory, ContextUsageDetailItem, ContextUsageGroup } from '@solus/contracts/types'

export interface ClaudeContextUsageReport {
  categories?: { name: string; tokens: number; isDeferred?: boolean }[]
  systemPromptSections?: { name: string; tokens: number }[]
  systemTools?: { name: string; tokens: number }[]
  mcpTools?: { name: string; tokens: number; serverName?: string }[]
  memoryFiles?: { path: string; tokens: number; type?: string }[]
  agents?: { agentType: string; tokens: number; source?: string }[]
  skills?: { skillFrontmatter?: { name: string; tokens: number; source?: string }[] }
}

const MAX_GROUP_ITEMS = 50

function bareToolName(wireName: string): string {
  const parts = wireName.split('__')
  if (parts.length < 3 || parts[0] !== 'mcp') return wireName
  return parts.slice(2).join('__') || wireName
}

function shortPath(path: string): string {
  const segments = path.split(/[\\/]/).filter(Boolean)
  return segments.slice(-2).join('/') || path
}

function toGroup(label: string, rows: ContextUsageDetailItem[]): ContextUsageGroup | null {
  const kept = rows.filter((row) => row.name.trim().length > 0 && row.tokens > 0)
  if (kept.length === 0) return null
  const tokens = kept.reduce((sum, row) => sum + row.tokens, 0)
  const items = [...kept].sort((a, b) => b.tokens - a.tokens).slice(0, MAX_GROUP_ITEMS)
  return { label, tokens, items }
}

export interface ContextBreakdown {
  categories?: ContextUsageCategory[]
  groups?: ContextUsageGroup[]
}

export function toContextBreakdown(report: ClaudeContextUsageReport): ContextBreakdown {
  const categories: ContextUsageCategory[] = []
  for (const row of report.categories ?? []) {
    if (row.name.trim().length === 0 || row.tokens <= 0) continue
    const category: ContextUsageCategory = {
      name: row.name,
      tokens: Math.max(0, Math.round(row.tokens)),
    }
    if (row.isDeferred) category.deferred = true
    categories.push(category)
  }

  const groups = [
    toGroup('System prompt', (report.systemPromptSections ?? [])
      .map((row) => ({ name: row.name, tokens: row.tokens }))),
    toGroup('System tools', (report.systemTools ?? [])
      .map((row) => ({ name: row.name, tokens: row.tokens }))),
    toGroup('MCP tools', (report.mcpTools ?? [])
      .map((row) => ({ name: bareToolName(row.name), tokens: row.tokens, detail: row.serverName }))),
    toGroup('Memory files', (report.memoryFiles ?? [])
      .map((row) => ({ name: shortPath(row.path), tokens: row.tokens, detail: row.type }))),
    toGroup('Skills', (report.skills?.skillFrontmatter ?? [])
      .map((row) => ({ name: row.name, tokens: row.tokens, detail: row.source }))),
    toGroup('Agents', (report.agents ?? [])
      .map((row) => ({ name: row.agentType, tokens: row.tokens, detail: row.source }))),
  ].filter((group): group is ContextUsageGroup => group !== null)

  const breakdown: ContextBreakdown = {}
  if (categories.length > 0) breakdown.categories = categories
  if (groups.length > 0) breakdown.groups = groups
  return breakdown
}
