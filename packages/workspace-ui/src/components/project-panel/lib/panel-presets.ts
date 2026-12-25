import { QUOTA_PROVIDER_IDS } from "@solus/client-core/project-panel"
import { inPanelOrder } from "./panel-order"
import { DEFAULT_PERSONAL_SETTINGS } from "@solus/contracts/settings"
import type { AgentId } from "@solus/contracts/types"
import { isPanelRowVisible, usageProviderItemId, type PanelSection, type ProjectPanelItemId } from "./panel-items"

export interface PanelPreset {
  id: "minimal" | "standard" | "everything"
  label: string
  description: string
  hiddenItems: readonly string[]
  preview: readonly { tone: "row" | "usage"; width: number; startsSection?: boolean }[]
}

export const PANEL_PRESETS: readonly PanelPreset[] = [
  {
    id: "minimal",
    label: "Minimal",
    description: "The project, the branch, and its changes",
    hiddenItems: [
      "environment.host",
      "environment.view",
      "environment.mcp",
      "environment.usage",
      "git.commit",
      "git.pullRequestAction",
      "git.discard",
      "git.pullRequest",
      "git.otherPullRequests",
      "git.issues",
      "resources",
      "bookmarks",
      "servers",
      "goal",
      "agents",
      "webhooks",
    ],
    preview: [
      { tone: "row", width: 62 },
      { tone: "row", width: 46 },
      { tone: "row", width: 54, startsSection: true },
      { tone: "row", width: 38 },
    ],
  },
  {
    id: "standard",
    label: "Standard",
    description: "All except host resources, usage, and Git actions",
    hiddenItems: DEFAULT_PERSONAL_SETTINGS.projectPanelHiddenItems,
    preview: [
      { tone: "row", width: 62 },
      { tone: "row", width: 46 },
      { tone: "row", width: 54, startsSection: true },
      { tone: "row", width: 38 },
      { tone: "row", width: 70 },
      { tone: "row", width: 50, startsSection: true },
    ],
  },
  {
    id: "everything",
    label: "Everything",
    description: "All rows and the usage of each provider",
    hiddenItems: [],
    preview: [
      { tone: "row", width: 62 },
      { tone: "row", width: 46 },
      { tone: "usage", width: 86 },
      { tone: "usage", width: 64 },
      { tone: "row", width: 54, startsSection: true },
      { tone: "row", width: 38 },
      { tone: "row", width: 70 },
      { tone: "row", width: 50, startsSection: true },
    ],
  },
]

export interface PanelChoiceRow {
  id: ProjectPanelItemId
  label: string
  provider?: AgentId
}

export function panelChoiceRows(section: PanelSection, usageProviders: readonly { id: AgentId; label: string }[], order: readonly string[] = []): PanelChoiceRow[] {
  const choices = section.rows.flatMap((row): PanelChoiceRow[] => {
    if (row.id === "environment.usage" && usageProviders.length > 0) {
      return inPanelOrder(usageProviders, QUOTA_PROVIDER_IDS).map((provider) => ({ id: usageProviderItemId(provider.id), label: provider.label, provider: provider.id }))
    }
    return [row]
  })
  return inPanelOrder(choices, order)
}

export function matchingPanelPreset(hidden: readonly string[], rowIds: readonly ProjectPanelItemId[]): PanelPreset | undefined {
  return PANEL_PRESETS.find((preset) =>
    rowIds.every((id) => isPanelRowVisible(hidden, id) === isPanelRowVisible(preset.hiddenItems, id)),
  )
}
