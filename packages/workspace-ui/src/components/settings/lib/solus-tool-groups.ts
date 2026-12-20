import { SOLUS_TOOL_GROUPS, browserActions, isSolusToolEnabled, sessionToolSwitch, solusAgentToolName, type SolusToolPreferences } from '@solus/contracts/agent-tools'

const browserSearch = new Map(Object.entries(browserActions).map(([tool, actions]) => [
  tool, actions.options.map(action => `browser ${action.replaceAll('_', ' ')}`),
]))

export function matchingToolGroups(query: string) {
  const search = query.trim().toLowerCase().replaceAll('_', ' ')
  const exact = sessionToolSwitch(solusAgentToolName(search.replaceAll(' ', '_')) ?? '')
  return SOLUS_TOOL_GROUPS.map((group) => ({
    ...group,
    visibleTools: group.tools.filter((name) =>
      name === exact || `${group.label} solus tools ${name.replaceAll('_', ' ')}`.toLowerCase().includes(search)
      || toolLabel(name).toLowerCase().includes(search)
      || browserSearch.get(name)?.some(action => action.includes(search))),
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
  if (name === 'solus_session_start') return 'Start sessions and delegate tasks'
  if (name === 'read_session_exchange') return 'Read session results and task status'
  if (name === 'solus_session_stop') return 'Stop sessions and cancel tasks'
  if (name === 'browser_status') return 'Browser status, tabs, profiles, downloads and permissions'
  if (name === 'browser_navigate') return 'Browser navigation, viewport and appearance'
  if (name === 'browser_manage') return 'Browser bookmarks and history'
  if (name === 'browser_record') return 'Browser recording'
  if (name === 'browser_act') return 'Browser actions and file uploads'
  const words = name.replaceAll('_', ' ')
  return words[0].toUpperCase() + words.slice(1)
}
