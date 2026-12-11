import { useListened } from "@solus-mobile/app/app-context";
import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import { uuidv4 } from "../../lib/uuid";
import { ThreadUndoNotice } from "./ThreadUndoNotice";
import { use, useMemo, useState } from "react";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useNavigation } from "@react-navigation/native";
import { Platform } from "react-native";
import { useGT, useMessages } from "gt-react-native";

import { usePendingDraftTasks } from "./pending-draft-tasks";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import { folderChoices, hostRows, hostsState } from "../layout/workspace/host-stores";
import { AndroidHomeFabLayout } from "./AndroidHomeFab";
import { HomeScreen } from "./HomeScreen";
import { useHomeListOptions } from "./home-list-options";
import { runWhenHomeCovered, useHomeRouteVisible } from "./home-route-visibility";
import { useListFolderFilter } from "./list-folder-filter";
import { useThreadSearchHistory } from "./useThreadSearchHistory";
import { usePendingTaskListActions } from "./usePendingTaskListActions";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { openSettings } from "../settings/settings-navigation";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { WorkspaceListEmptyDetail } from "../layout/workspace/WorkspaceListEmptyDetail";
import { WorkspaceListHeader } from "../layout/workspace/WorkspaceListHeader";
import { buildListFilterMenuItems, listFilterHosts } from "./home-list-filter-menu";
import { useHostDisplay } from "../../lib/use-host-display";

export function HomeRouteScreen() {
  const gt = useGT();
  const m = useMessages();
  const nativePrimaryColumn = use(NativePrimaryColumnContext);
  const { layout, setPrimarySidebarSearchQuery, startNewTask } = useAdaptiveWorkspaceLayout();
  const { primarySidebarSearchQuery } = useWorkspacePaneState();
  const selectDetail = useSelectWorkspaceDetail();
  const hostsSummary = useListened(hostsState.changes, hostsState.summary);
  const folderCount = useListened(folderChoices.changes, () => folderChoices.choices().length);
  const visible = useHomeRouteVisible();
  const navigation = useNavigation();
  const workspace = useWorkspaceTabs();
  const [localSearchQuery, setLocalSearchQuery] = useState("");
  const searchQuery =
    Platform.OS === "android"
      ? primarySidebarSearchQuery
      : (workspace?.state.tabs.threads.query ?? localSearchQuery);
  const setSearchQuery = (query: string) => {
    if (Platform.OS === "android") setPrimarySidebarSearchQuery(query);
    else if (workspace) workspace.dispatch({ type: "query", query, tab: "threads" });
    else setLocalSearchQuery(query);
  };
  const { remember: rememberQuery } = useThreadSearchHistory(setSearchQuery);
  const clearsSearchOnOpen = Platform.OS !== "android" && !layout.usesSplitView;
  const selectThreadRoute = (params: ReactNavigation.RootParamList["Thread"]) => {
    rememberQuery(searchQuery);
    if (searchQuery !== "" && clearsSearchOnOpen && workspace)
      runWhenHomeCovered(() => workspace.cancelSearch("threads"));
    selectDetail({ name: "Thread", params });
  };
  const handleSelectSession = (row: SessionRow) => {
    selectThreadRoute({ environmentId: row.hostId, threadId: row.sessionId });
  };
  const handleNewSessionOnBranch = (row: SessionRow) => {
    selectThreadRoute({
      draft: {
        requestId: uuidv4(),
        environmentId: row.hostId,
        projectId: row.placement.folderPath,
        branch: row.record.branch,
        worktreePath: row.record.isWorktree ? row.record.cwd : null,
      },
    });
  };

  const pendingTasks = usePendingDraftTasks();
  const { openPendingTask, confirmDeletePendingTask } =
    usePendingTaskListActions(selectThreadRoute);
  const display = useHostDisplay();
  const allHosts = useListened(hostRows.changes, hostRows.rows);
  const hosts = useMemo(() => listFilterHosts(allHosts), [allHosts]);
  const availableHostIds = useMemo(() => new Set(hosts.map((host) => host.hostId)), [hosts]);
  const {
    options: listOptions,
    setSelectedHostId,
    setSelectedFolderKey,
  } = useHomeListOptions(availableHostIds);
  const selectedHostId = listOptions.selectedHostId;
  const folderFilter = useListFolderFilter(selectedHostId, listOptions.selectedFolderKey);
  const selectedFolderGroupKey = folderFilter.selected?.key ?? null;

  if (layout.usesSplitView && !nativePrimaryColumn) {
    return (
      <WorkspaceListEmptyDetail
        hasConnections={hostsSummary.hostCount > 0}
        onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
        onStartNewTask={startNewTask}
      />
    );
  }

  return (
    <AndroidHomeFabLayout onStartNewTask={startNewTask}>
      <>
        <WorkspaceListHeader
          accessibilityLabel={gt("Solus, Threads")}
          onOpenEnvironments={() => openSettings(navigation, "SettingsEnvironments")}
          search={{
            value: searchQuery,
            onChangeText: setSearchQuery,
            placeholder: gt("Search", { $context: "search field placeholder" }),
            accessibilityLabel: gt("Search threads"),
          }}
          filter={{
            customized: selectedHostId !== null || selectedFolderGroupKey !== null,
            items: buildListFilterMenuItems(
              {
                hosts: display.rows(hosts, (host) => host.hostId),
                folderGroups: folderFilter.options,
                selectedHostId,
                selectedFolderGroupKey,
                onHostChange: setSelectedHostId,
                onFolderGroupChange: setSelectedFolderKey,
                onAddProject: () =>
                  navigation.navigate(
                    "AddProject",
                    selectedHostId ? { environmentId: selectedHostId } : undefined,
                  ),
              },
              m,
            ),
          }}
        />

        <HomeScreen
          hostsSummary={hostsSummary}
          folderCount={folderCount}
          hosts={hosts}
          folderGroups={folderFilter.options}
          folderScope={folderFilter.selected}
          onAddConnection={() => openSettings(navigation, "SettingsEnvironmentNew")}
          onHostChange={setSelectedHostId}
          onFolderGroupChange={setSelectedFolderKey}
          onSelectSession={handleSelectSession}
          onSelectPendingTask={openPendingTask}
          onDeletePendingTask={confirmDeletePendingTask}
          onNewSessionOnBranch={handleNewSessionOnBranch}
          pendingTasks={pendingTasks}
          searchQuery={searchQuery}
          selectedHostId={selectedHostId}
          visible={visible}
        />
        <ThreadUndoNotice visible={visible} />
      </>
    </AndroidHomeFabLayout>
  );
}
