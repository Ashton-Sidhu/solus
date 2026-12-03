import type { SettingsTab } from '../../../contexts/workspace/routing/route-registry'

/**
 * The groups of the settings sidebar, in T3 Code's order: preferences first, then
 * Agents, Code, and Connections, and the rarely opened pages last. A group with a
 * hidden heading is set apart by space alone. Account & sync is a page of More;
 * sign-in lives in the session sidebar's account footer, not in Settings.
 * Organization and Policy live inside the unified Solus Cloud page.
 */
export const SETTINGS_NAV_GROUPS = ['Preferences', 'Agents', 'Code', 'Connections', 'More'] as const
export type SettingsNavGroup = (typeof SETTINGS_NAV_GROUPS)[number]

const HIDDEN_HEADINGS: ReadonlySet<SettingsNavGroup> = new Set(['Preferences', 'More'])

export interface SettingsNavPage<Tab extends { id: SettingsTab; group: SettingsNavGroup }> {
  group: SettingsNavGroup
  headingHidden: boolean
  items: Tab[]
}

/** The sidebar item that owns a settings route: Organization and Policy live inside Solus Cloud. */
export function settingsNavTabId(tabId: SettingsTab): SettingsTab {
  return tabId === 'organization' || tabId === 'policy' ? 'cloud' : tabId
}

/** True when the page has its own sidebar row. Organization and Policy live inside Solus Cloud. */
export function settingsTabShown(tabId: SettingsTab, _isSignedIn: boolean): boolean {
  return tabId !== 'organization' && tabId !== 'policy'
}

/** The group a page is in. */
export function settingsTabGroup(tab: { id: SettingsTab; group: SettingsNavGroup }, _isSignedIn: boolean): SettingsNavGroup {
  return tab.group
}

/** The sidebar groups of these pages, in the order above, without empty groups. */
export function settingsNavGroups<Tab extends { id: SettingsTab; group: SettingsNavGroup }>(
  tabs: readonly Tab[],
  isSignedIn: boolean,
): SettingsNavPage<Tab>[] {
  return SETTINGS_NAV_GROUPS.map((group) => ({
    group,
    headingHidden: HIDDEN_HEADINGS.has(group),
    items: tabs.filter((tab) => settingsTabGroup(tab, isSignedIn) === group),
  })).filter((section) => section.items.length > 0)
}
