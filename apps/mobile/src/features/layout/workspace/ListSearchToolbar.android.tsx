import { usePullRequestSearch } from "../../pull-requests/usePullRequestSearch";
import { useNavigation } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useEffect } from "react";
import { BackHandler, Keyboard } from "react-native";
import { AppBar } from "../../../components/ui/AppBar";
import { appBarMenuItemsFromActions } from "../../../components/ui/menuActionItems";
import { useHardwareKeyboardCommand } from "../../keyboard/hardwareKeyboardCommands";
import { WorkspaceConnectionTitle } from "../../home/WorkspaceConnectionTitle";
import type { SharedSlotTab } from "./navigation-tab-order";
import { SharedSlotTitle } from "./SharedSlotTitle";
import { useWorkspaceTabs } from "./WorkspaceTabsContext";
import type { PullRequestFilterMenu } from "../../pull-requests/PullRequestListFilters";
import { openSettings } from "../../settings/settings-navigation";

export function ListSearchToolbar(props: {
  readonly tab: SharedSlotTab;
  readonly filters?: PullRequestFilterMenu | null;
  readonly onRequestVisibility?: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  const { filters, tab: section } = props;
  const workspace = useWorkspaceTabs()!;
  const submitPullRequest = usePullRequestSearch();
  const { dispatch, getScrollOffset, recordScrollOffset, isTabActive } = workspace;
  const { onRequestVisibility } = props;
  const tab = workspace.state.tabs[section];
  const searching = tab.searchMode !== "resting";
  const openSearch = () => {
    onRequestVisibility?.();
    dispatch({
      type: "scroll",
      tab: section,
      offset: getScrollOffset(section),
    });
    dispatch({ type: "search", tab: section });
    return true;
  };
  useHardwareKeyboardCommand("focusSearch", openSearch);
  const closeSearch = () => {
    Keyboard.dismiss();
    recordScrollOffset(section, tab.searchEntryOffset);
    dispatch({ type: "cancel", tab: section });
  };
  useEffect(() => {
    if (!searching) return;
    const subscription = BackHandler.addEventListener("hardwareBackPress", () => {
      const state = navigation.getState();
      if (!state || state.routes[state.index]?.name !== "Home" || !isTabActive(section))
        return false;
      if (Keyboard.isVisible()) Keyboard.dismiss();
      else closeSearch();
      return true;
    });
    return () => subscription.remove();
  }, [searching, closeSearch, navigation, isTabActive, section]);
  return (
    <AppBar
      title="Solus"
      titleContent={
        <WorkspaceConnectionTitle
          grow
          onPress={() => openSettings(navigation, "SettingsEnvironments")}
          brand={<SharedSlotTitle tab={section} />}
        />
      }
      search={{
        value: tab.query,
        onSubmit: section === "pullRequests" ? () => submitPullRequest(tab.query) : undefined,
        onChangeText: (query) => dispatch({ type: "query", tab: section, query }),
        placeholder: section === "issues" ? gt("Search issues") : gt("Search PRs or paste a PR URL"),
        active: searching,
        onOpen: openSearch,
        onClose: closeSearch,
      }}
      menus={
        filters
          ? [
              {
                title: section === "issues" ? gt("Filter issues") : gt("Filter pull requests"),
                icon: filters.customized
                  ? "line.3.horizontal.decrease.circle.fill"
                  : "line.3.horizontal.decrease.circle",
                items: appBarMenuItemsFromActions(filters.actions, filters.onSelect),
              },
            ]
          : undefined
      }
    />
  );
}
