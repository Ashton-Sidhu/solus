export const QUOTA_PROVIDER_IDS = ['claude-code', 'codex', 'antigravity'] as const

const SESSION_LOCATION_ROWS = [
  { id: "environment.host", label: "Host" },
  { id: "environment.checkout", label: "Folder or worktree" },
] as const

export function sessionLocationRows(checkoutFirst: boolean) {
  return checkoutFirst ? [SESSION_LOCATION_ROWS[1], SESSION_LOCATION_ROWS[0]] as const : SESSION_LOCATION_ROWS
}

export function panelHiddenItems(stored: readonly string[]): readonly string[] {
  if (!stored.includes("environment.project")) return stored
  const hidden = new Set(stored)
  hidden.delete("environment.project")
  hidden.add("environment.folders")
  for (const row of SESSION_LOCATION_ROWS) hidden.add(row.id)
  return [...hidden]
}

export const PROJECT_PANEL_SECTIONS = [
  {
    id: "environment",
    label: "Environment",
    rows: [
      { id: "environment.folders", label: "Project" },
      SESSION_LOCATION_ROWS[0],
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
      { id: "git.conflicts", label: "Merge conflicts" },
      { id: "git.pullRequest", label: "Linked pull request" },
      { id: "git.otherPullRequests", label: "Other linked pull requests" },
      { id: "git.issues", label: "Linked issues" },
      { id: "git.commit", label: "Commit and push" },
      { id: "git.changes", label: "Changes" },
      { id: "git.pullRequestAction", label: "Create or sync pull request" },
      { id: "git.discard", label: "Discard changes" },
      { id: "git.setup", label: "Repository setup" },
    ],
  },
  { id: "resources", label: "Host resources", rows: [] },
  { id: "bookmarks", label: "Bookmarks", rows: [] },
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
export type ProjectPanelItemId = PanelSectionId | PanelRowId | UsageProviderItemId | "environment.checkout"

const USAGE_PROVIDER_PREFIX = 'environment.usage.'

export function usageProviderItemId(provider: string): UsageProviderItemId {
  return `${USAGE_PROVIDER_PREFIX}${provider}`
}

function childItemIds(id: string): string[] {
  if (id === "environment.usage") return QUOTA_PROVIDER_IDS.map(usageProviderItemId)
  const children: string[] = PROJECT_PANEL_SECTIONS.find((section) => section.id === id)?.rows.map((row) => row.id) ?? []
  if (id === "environment") children.push("environment.checkout")
  return children
}

function parentItemIds(id: string): string[] {
  const parts = id.split(".")
  return parts.slice(1).map((_, index) => parts.slice(0, index + 1).join("."))
}

function withoutItem(hidden: readonly string[], id: string): string[] {
  return hidden.filter((hiddenId) => hiddenId !== id && !hiddenId.startsWith(`${id}.`))
}

export function isPanelRowVisible(hidden: readonly string[], id: ProjectPanelItemId): boolean {
  return ![id, ...parentItemIds(id)].some((itemId) => hidden.includes(itemId))
}

export function withPanelRowShown(hidden: readonly string[], id: ProjectPanelItemId, shown: boolean): string[] {
  const parents = parentItemIds(id)
  if (shown) {
    const next = new Set(hidden)
    for (const parent of parents) {
      if (next.delete(parent)) for (const child of childItemIds(parent)) next.add(child)
    }
    return withoutItem([...next], id)
  }
  let next = [...withoutItem(hidden, id), id]
  for (const parent of parents.reverse()) {
    if (!childItemIds(parent).every((child) => next.includes(child))) break
    next = [...withoutItem(next, parent), parent]
  }
  return next
}

export function hiddenUsageProviders(hidden: readonly string[]): string[] {
  return hidden.filter((id) => id.startsWith(USAGE_PROVIDER_PREFIX)).map((id) => id.slice(USAGE_PROVIDER_PREFIX.length))
}

export function withPanelSectionShown(
  hidden: readonly string[],
  id: PanelSectionId,
  rowIds: readonly ProjectPanelItemId[],
  shown: boolean,
): string[] {
  const others = hidden.filter((hiddenId) => hiddenId !== id)
  if (!shown) return [...others, id]
  return rowIds.some((rowId) => isPanelRowVisible(others, rowId)) ? others : withoutItem(hidden, id)
}
