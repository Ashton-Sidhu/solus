import { DEFAULT_PERSONAL_SETTINGS } from "@solus/contracts/settings"


export const PROJECT_PANEL_SECTIONS = [
  {
    id: "environment",
    label: "Environment",
    rows: [
      { id: "environment.project", label: "Project" },
      { id: "environment.terminal", label: "Open in" },
      { id: "environment.view", label: "Browser, builds, and threads" },
      { id: "environment.mcp", label: "MCP servers" },
      { id: "environment.usage", label: "Usage" },
    ],
  },
  {
    id: "git",
    label: "Git",
    rows: [
      { id: "git.repositories", label: "Repositories" },
      { id: "git.branch", label: "Branch" },
      { id: "git.commit", label: "Commit and push" },
      { id: "git.changes", label: "Changes" },
      { id: "git.pullRequestAction", label: "Create or sync pull request" },
      { id: "git.discard", label: "Discard changes" },
      { id: "git.conflicts", label: "Merge conflicts" },
      { id: "git.pullRequest", label: "Linked pull request" },
      { id: "git.otherPullRequests", label: "Other linked pull requests" },
      { id: "git.issues", label: "Linked issues" },
      { id: "git.setup", label: "Repository setup" },
    ],
  },
  { id: "servers", label: "Running servers", rows: [] },
  {
    id: "goal",
    label: "Goal",
    rows: [
      { id: "goal.objective", label: "Objective" },
      { id: "goal.details", label: "Cost and time" },
      { id: "goal.budget", label: "Token budget" },
    ],
  },
  {
    id: "agents",
    label: "Agents",
    rows: [
      { id: "agents.running", label: "Running agents" },
      { id: "agents.previous", label: "Previous agents" },
    ],
  },
  { id: "webhooks", label: "Webhooks", rows: [] },
] as const

export type PanelSection = (typeof PROJECT_PANEL_SECTIONS)[number]
export type PanelSectionId = PanelSection["id"]
export type PanelRowId = PanelSection["rows"][number]["id"]
export type UsageProviderItemId = `environment.usage.${string}`
export type ProjectPanelItemId = PanelSectionId | PanelRowId | UsageProviderItemId

const USAGE_PROVIDER_PREFIX = 'environment.usage.'

export function usageProviderItemId(provider: string): UsageProviderItemId {
  return `${USAGE_PROVIDER_PREFIX}${provider}`
}

export function hiddenUsageProviders(hidden: readonly string[]): string[] {
  return hidden.filter((id) => id.startsWith(USAGE_PROVIDER_PREFIX)).map((id) => id.slice(USAGE_PROVIDER_PREFIX.length))
}

export function projectPanelSections(showDesktopSections: boolean): readonly PanelSection[] {
  return showDesktopSections ? PROJECT_PANEL_SECTIONS : PROJECT_PANEL_SECTIONS.filter((section) => section.id !== "agents")
}

export function isPanelItemShown(hidden: readonly string[], id: ProjectPanelItemId): boolean {
  return !hidden.includes(id)
}

export function isDefaultPanelHiddenItems(hidden: readonly string[]): boolean {
  const defaults = DEFAULT_PERSONAL_SETTINGS.projectPanelHiddenItems
  if (hidden.length !== defaults.length) return false
  return defaults.every((id) => hidden.includes(id))
}

export function withPanelItemShown(hidden: readonly string[], id: ProjectPanelItemId, shown: boolean): string[] {
  const others = hidden.filter((hiddenId) => hiddenId !== id)
  return shown ? others : [...others, id]
}

const GIT_ACTION_ROW_IDS = new Map<string, PanelRowId>([
  ["commit", "git.commit"],
  ["changes", "git.changes"],
  ["pull-requests", "git.pullRequestAction"],
  ["discard", "git.discard"],
  ["conflict", "git.conflicts"],
])

export function isGitActionRowShown(hidden: readonly string[], key: string): boolean {
  const id = GIT_ACTION_ROW_IDS.get(key)
  return !id || !hidden.includes(id)
}

export function isSectionShown(hidden: readonly string[], id: PanelSectionId): boolean {
  if (hidden.includes(id)) return false
  const section = PROJECT_PANEL_SECTIONS.find((candidate) => candidate.id === id)
  const rows: readonly { id: string }[] = section?.rows ?? []
  return rows.length === 0 || rows.some((row) => !hidden.includes(row.id))
}

export function hasGitRowsBesideRepositories(hidden: readonly string[]): boolean {
  return isSectionShown([...hidden, "git.repositories"], "git")
}

export function allPanelItemsHidden(hidden: readonly string[], showDesktopSections: boolean): boolean {
  return projectPanelSections(showDesktopSections).every((section) => !isSectionShown(hidden, section.id))
}

export function shownRowCount(hidden: readonly string[], section: PanelSection): number {
  const rows: readonly { id: string }[] = section.rows
  return rows.filter((row) => !hidden.includes(row.id)).length
}

export type PanelMenuAnchor = HTMLElement | { getBoundingClientRect: () => DOMRect }

export function pointAnchor(x: number, y: number): PanelMenuAnchor {
  return { getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }) }
}
