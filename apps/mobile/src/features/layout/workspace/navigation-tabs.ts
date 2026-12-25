import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import {
  hiddenNavigationTabsPreference,
  sharedSlotTabPreference,
} from "@solus-mobile/features/preferences/device-preference-fields";
import { msg } from "gt-react-native";
import { Platform } from "react-native";
import {
  NAVIGATION_TAB_LABELS,
  effectiveHiddenNavigationTabs,
  enabledNavigationTabs,
  type NavigationTab,
} from "./navigation-tab-order";
import type { AppSymbolName } from "../../../components/ui/AppSymbol";
import { solus } from "../../../runtime";
import { PullRequestGlyph } from "../../pull-requests/pullRequestGlyphs";
import { useWorkspaceTabControls } from "./WorkspaceTabsContext";

export const WORKSPACE_TAB_LABELS = {
  ...NAVIGATION_TAB_LABELS,
  ...(Platform.OS === "ios"
    ? {
        threads: msg("Chats", { $context: "navigation tab, list of chat threads" }),
        pullRequests: msg("PRs", { $context: "navigation tab, pull requests" }),
      }
    : {}),
};

export const NAVIGATION_TAB_ICONS = {
  threads: "text.bubble",
  pullRequests: PullRequestGlyph.pullRequest,
  issues: "git.issue",
} as const satisfies Readonly<Record<NavigationTab, AppSymbolName>>;

export function useEnabledNavigationTabs() {
  const hidden = useDevicePreference(solus.devicePreferences, hiddenNavigationTabsPreference);
  const sharedSlotTab = useDevicePreference(solus.devicePreferences, sharedSlotTabPreference);
  const selected = useWorkspaceTabControls()?.selectedTab ?? "threads";
  return enabledNavigationTabs(effectiveHiddenNavigationTabs(hidden, selected, sharedSlotTab));
}
