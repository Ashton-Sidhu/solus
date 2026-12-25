import { msg } from "gt-react-native";

export const NAVIGATION_TAB_ORDER = ["threads", "pullRequests", "issues"] as const;
export type NavigationTab = (typeof NAVIGATION_TAB_ORDER)[number];

export const SHARED_SLOT_TABS = ["pullRequests", "issues"] as const;
export type SharedSlotTab = (typeof SHARED_SLOT_TABS)[number];

export function isSharedSlotTab(value: unknown): value is SharedSlotTab {
  return SHARED_SLOT_TABS.some((tab) => tab === value);
}

export function sharedSlotAbsentee(
  selected: NavigationTab,
  last: SharedSlotTab | undefined,
  hidden: readonly SharedSlotTab[] = [],
): SharedSlotTab {
  let holder = isSharedSlotTab(selected) ? selected : last === "issues" ? last : "pullRequests";
  if (hidden.includes(holder)) holder = holder === "issues" ? "pullRequests" : "issues";
  return holder === "issues" ? "pullRequests" : "issues";
}

export function effectiveHiddenNavigationTabs(
  saved: readonly string[] | undefined,
  selected: NavigationTab,
  last: SharedSlotTab | undefined,
): readonly SharedSlotTab[] {
  const hidden = resolveHiddenNavigationTabs(saved);
  return [...hidden, sharedSlotAbsentee(selected, last, hidden)];
}

export const NAVIGATION_TAB_LABELS: Readonly<Record<NavigationTab, string>> = {
  threads: msg("Threads", { $context: "navigation tab, list of chat threads" }),
  pullRequests: msg("Pulls", { $context: "navigation tab, pull requests" }),
  issues: msg("Issues", { $context: "navigation tab, issues from an issue tracker" }),
};

export function resolveHiddenNavigationTabs(saved?: readonly unknown[]): readonly SharedSlotTab[] {
  return [...new Set(saved?.filter(isSharedSlotTab) ?? [])];
}

export function toggleNavigationTabVisibility(
  saved: readonly unknown[] | undefined,
  tab: SharedSlotTab,
) {
  const hidden = resolveHiddenNavigationTabs(saved);
  return hidden.includes(tab) ? hidden.filter((candidate) => candidate !== tab) : [...hidden, tab];
}

export function enabledNavigationTabs(hidden: readonly NavigationTab[]): NavigationTab[] {
  return NAVIGATION_TAB_ORDER.filter((tab) => !hidden.includes(tab));
}

export function selectedNavigationTab(
  selected: NavigationTab,
  settingsOpen: boolean,
  enabled: readonly NavigationTab[],
): NavigationTab | "settings" {
  return settingsOpen || !enabled.includes(selected) ? "settings" : selected;
}
