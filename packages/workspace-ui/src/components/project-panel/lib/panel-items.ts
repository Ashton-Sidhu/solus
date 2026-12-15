import { DEFAULT_PERSONAL_SETTINGS } from "@solus/contracts/settings"
import {
  PROJECT_PANEL_SECTIONS,
  type PanelRowId,
  type PanelSection,
  type PanelSectionId,
  type ProjectPanelItemId,
} from "@solus/client-core/project-panel"

export {
  PROJECT_PANEL_SECTIONS,
  hiddenUsageProviders,
  isPanelRowVisible,
  usageProviderItemId,
  withPanelRowShown,
  withPanelSectionShown,
  type PanelSection,
  type PanelSectionId,
  type ProjectPanelItemId,
} from "@solus/client-core/project-panel"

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

export type PanelMenuAnchor = HTMLElement | { getBoundingClientRect: () => DOMRect }

export function pointAnchor(x: number, y: number): PanelMenuAnchor {
  return { getBoundingClientRect: () => DOMRect.fromRect({ x, y, width: 0, height: 0 }) }
}
