import { SOLUS_TOOL_GROUPS, browserActionName, isSolusToolEnabled, type SolusToolPreferences } from '@solus/contracts/agent-tools'

export function matchingToolGroups(query: string) {
  const search = query.trim().toLowerCase().replaceAll('_', ' ')
  return SOLUS_TOOL_GROUPS.map((group) => ({
    ...group,
    visibleTools: group.tools.filter((name) =>
      `${group.label} solus tools ${name.replaceAll('_', ' ')}`.toLowerCase().includes(search)
      || (name === 'browser_act' && (toolLabel(name).toLowerCase().includes(search)
        || browserActionName.options.some(action => `browser ${action}`.includes(search))))),
  })).filter((group) => group.visibleTools.length > 0)
}

export function groupEnabled(tools: readonly string[], preferences: SolusToolPreferences): boolean {
  return tools.every((name) => isSolusToolEnabled(name, preferences))
}

export function groupPatch(tools: readonly string[], enabled: boolean): SolusToolPreferences {
  return Object.fromEntries(tools.map((name) => [name, enabled]))
}

export function groupSummary(tools: readonly string[], preferences: SolusToolPreferences | null | undefined): string {
  const total = tools.length
  const noun = total === 1 ? 'tool' : 'tools'
  if (!preferences) return `${total} ${noun}`
  const enabled = tools.filter((name) => isSolusToolEnabled(name, preferences)).length
  if (enabled === total) return `All ${total} ${noun} on`
  if (enabled === 0) return `All ${total} ${noun} off`
  return `${enabled} of ${total} ${noun} on`
}

export function toolLabel(name: string): string {
  if (name === 'browser_act') return 'Browser actions and file uploads'
  const words = name.replaceAll('_', ' ')
  return words[0].toUpperCase() + words.slice(1)
}
