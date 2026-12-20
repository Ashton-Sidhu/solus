import type { LegendListRef } from "@legendapp/list/react-native";
import { SessionListTour } from "../onboarding/WorkspaceTour";
import { useListened } from "@solus-mobile/app/app-context";
import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import { useHostDisplay } from "../../lib/use-host-display";
import { isWaitingForSessions } from "@solus-mobile/features/workspace/hosts-state";
import { useGT, useMessages } from "gt-react-native";
import { ThreadUndoNotice } from "../home/ThreadUndoNotice";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import {
  useAppearancePreferences,
  useAndroidFloatingTabs,
} from "../settings/appearance/AppearancePreferencesProvider";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { THREAD_LIST_ROW_LAYOUT } from "./threadListAnimations";
import { useEffect, useMemo, useRef } from "react";
import { Platform, StyleSheet, View, type ViewInstance } from "react-native";
import { GestureDetector, useNativeGesture } from "react-native-gesture-handler";
import { FLOATING_TABS } from "../layout/workspace/floating-workspace-tabs";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { settleLaunchSplashHomeRows } from "../home/home-launch-splash";
import { usePendingDraftTasks, type PendingDraftTask } from "../home/pending-draft-tasks";
import { useDisplayedSessionList, useHomeListOptions } from "../home/home-list-options";
import { buildListFilterMenuItems, listFilterHosts } from "../home/home-list-filter-menu";
import { useListFolderFilter } from "../home/list-folder-filter";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "../home/thread-swipe-actions";
import { usePendingTaskListActions } from "../home/usePendingTaskListActions";
import { useFabScroll } from "../home/FabScrollContext";
import { hostRows, hostsState } from "../layout/workspace/host-stores";
import { WorkspaceListHeader } from "../layout/workspace/WorkspaceListHeader";
import { WorkspaceSidebarColumn } from "../layout/workspace/WorkspaceSidebarColumn";
import { useThreadSearchHistory } from "../home/useThreadSearchHistory";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { SessionListRowProvider } from "./session-list-row-scope";
import { sessionListItemKey, sessionListItemType, useSessionListView } from "./session-list-view";
import { useOpenSessionPullRequests } from "./use-open-thread-pull-requests";

interface ThreadNavigationSidebarProps {
  readonly width: number;
  readonly visible: boolean;
  readonly selectedThreadKey: string | null;
  readonly onOpenSettings: () => void;
  readonly onOpenEnvironmentSettings: () => void;
  readonly onNewSessionOnBranch: (row: SessionRow) => void;
  readonly onAddProject: (hostId: string | null) => void;
  readonly onOpenPendingTask: (pendingTask: PendingDraftTask) => void;
  readonly onSearchQueryChange: (query: string) => void;
  readonly onSelectSession: (row: SessionRow) => void;
  readonly onRequestVisibility: () => void;
  readonly searchQuery: string;
}

export function ThreadNavigationSidebar(props: ThreadNavigationSidebarProps) {
  return (
    <WorkspaceSidebarColumn width={props.width}>
      <ThreadNavigationSidebarPane {...props} />
    </WorkspaceSidebarColumn>
  );
}

function ThreadNavigationSidebarPane(props: ThreadNavigationSidebarProps) {
  const gt = useGT();
  const searchHistory = useThreadSearchHistory(props.onSearchQueryChange);
  const messages = useMessages();
  const floatingTabsEnabled = useAndroidFloatingTabs();
  const { themeVariables: materialTheme } = useAppearancePreferences();
  const drawerColor = materialTheme["--color-drawer"];

  const insets = useSafeAreaInsets();
  const { fabClearance, fabSize } = useAndroidControlSizing();
  const hostsSummary = useListened(hostsState.changes, hostsState.summary);
  const sidebarScrollGesture = useNativeGesture();
  const pendingTasks = usePendingDraftTasks();
  const selectDetail = useSelectWorkspaceDetail();
  const { confirmDeletePendingTask } = usePendingTaskListActions((params) =>
    selectDetail({ name: "Thread", params }),
  );
  const openSessionPullRequests = useOpenSessionPullRequests();
  const display = useHostDisplay();
  const allHosts = useListened(hostRows.changes, hostRows.rows);
  const hosts = useMemo(() => listFilterHosts(allHosts), [allHosts]);
  const availableHostIds = useMemo(() => new Set(hosts.map((host) => host.hostId)), [hosts]);
  const { options, setSelectedHostId, setSelectedFolderKey } = useHomeListOptions(availableHostIds);
  const folderFilter = useListFolderFilter(options.selectedHostId, options.selectedFolderKey);
  const selectedFolderKey = folderFilter.selected?.key ?? null;
  const { onSelectSession, searchQuery } = props;
  const view = useSessionListView({
    visible: props.visible,
    pane: "sidebar",
    hostId: options.selectedHostId,
    folderScope: folderFilter.selected,
    searchQuery,
    openScopedKey: props.selectedThreadKey,
    pendingTasks,
    fullSwipeWidth: props.width - 20,
    simultaneousSwipeGesture: sidebarScrollGesture,
    onSelectSession: (row) => {
      searchHistory.remember(searchQuery);
      onSelectSession(row);
    },
    onNewSessionOnBranch: props.onNewSessionOnBranch,
    onOpenPullRequests: openSessionPullRequests,
    onSelectPendingTask: props.onOpenPendingTask,
    onDeletePendingTask: confirmDeletePendingTask,
  });
  const { items: listItems, search } = view;
  useDisplayedSessionList("sidebar", view.readItems, props.visible);

  const onFabScroll = useFabScroll();
  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
    onScroll: onFabScroll,
    onScrollBeginDrag: view.closeOpenSwipeable,
  });
  useEffect(() => {
    if (Platform.OS === "android" && listItems.length === 0) {
      settleLaunchSplashHomeRows();
    }
  }, [listItems.length]);
  const header = (
    <WorkspaceListHeader
      accessibilityLabel={gt("{appName}, Threads", { appName: "Solus" })}
      onOpenEnvironments={props.onOpenEnvironmentSettings}
      onOpenSettings={props.onOpenSettings}
      search={{
        value: props.searchQuery,
        onChangeText: props.onSearchQueryChange,
        placeholder: gt("Search", { $context: "search field placeholder" }),
        accessibilityLabel: gt("Search threads"),
      }}
      filter={{
        customized: options.selectedHostId !== null || selectedFolderKey !== null,
        items: buildListFilterMenuItems(
          {
            hosts: display.rows(hosts, (host) => host.hostId),
            folderGroups: folderFilter.options,
            selectedHostId: options.selectedHostId,
            selectedFolderGroupKey: selectedFolderKey,
            onHostChange: setSelectedHostId,
            onFolderGroupChange: setSelectedFolderKey,
            onAddProject: () => props.onAddProject(options.selectedHostId),
          },
          messages,
        ),
      }}
      sidebar={{
        width: props.width,
        visible: props.visible,
        onRequestVisibility: props.onRequestVisibility,
      }}
    />
  );
  const listRef = useRef<LegendListRef>(null);
  const listAnchor = useRef<ViewInstance>(null);
  const tour = (
    <SessionListTour
      list={listRef}
      anchor={listAnchor}
      hosts={hostsSummary}
      visible={props.visible}
      searchQuery={props.searchQuery}
      sidebar
    />
  );
  const showAddEnvironment =
    !hostsSummary.isLoading && !hostsSummary.hasReadyHost && hostsSummary.waitingHosts.length === 0;
  const listEmpty = (
    <View>
      <Text
        className={
          Platform.OS === "android"
            ? "px-4 py-4 text-center text-sm text-drawer-foreground-muted"
            : "px-2 py-4 text-sm text-drawer-foreground-muted"
        }
      >
        {hostsSummary.isLoading || isWaitingForSessions(hostsSummary)
          ? gt("Loading threads…")
          : hostsSummary.sessionListError
            ? hostsSummary.sessionListError
            : showAddEnvironment
              ? gt("No environments connected")
              : props.searchQuery.trim().length > 0
                ? search.isPending
                  ? gt("Searching thread messages…")
                  : search.hasFailed
                    ? gt("Couldn't search thread messages")
                    : gt("No matching threads")
                : folderFilter.selected !== null
                  ? gt("No threads in {project}", { project: folderFilter.selected.title })
                  : gt("No threads yet")}
      </Text>
      {showAddEnvironment ? (
        <View className={Platform.OS === "android" ? "self-center" : "px-2"}>
          <Button
            tone="primary"
            size="compact"
            icon="plus"
            label={gt("Add environment")}
            onPress={props.onOpenEnvironmentSettings}
          />
        </View>
      ) : null}
    </View>
  );

  if (Platform.OS === "ios") {
    return (
      <>
        {header}
        <View ref={listAnchor} collapsable={false} className="flex-1">
          {tour}
          <SessionListRowProvider visible={props.visible} scope={view.scope}>
          <SwipeableScrollGateProvider enabled={swipeEnabled}>
            <GestureDetector gesture={sidebarScrollGesture}>
              <AnimatedLegendList
                renderScrollComponent={NativeScrollView}
                itemLayoutAnimation={THREAD_LIST_ROW_LAYOUT}
                onLoad={settleLaunchSplashHomeRows}
                ref={listRef}
                data={listItems}
                drawDistance={500}
                estimatedItemSize={64}
                extraData={view.extraData}
                getItemType={sessionListItemType}
                keyExtractor={sessionListItemKey}
                renderItem={view.renderItem}
                automaticallyAdjustsScrollIndicatorInsets
                contentInsetAdjustmentBehavior="automatic"
                contentContainerStyle={[
                  styles.threadListContent,
                  {
                    paddingBottom: Math.max(insets.bottom, 16) + 16,
                    paddingTop: 6,
                  },
                ]}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                {...scrollGateHandlers}
                recycleItems
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}
                style={styles.threadList}
                ListEmptyComponent={listEmpty}
              />
            </GestureDetector>
          </SwipeableScrollGateProvider>
          </SessionListRowProvider>
          <ThreadUndoNotice visible={props.visible} />
        </View>
      </>
    );
  }

  return (
    <View ref={listAnchor} collapsable={false} testID="thread-navigation-sidebar" className="flex-1 bg-header">
      {tour}
      <View
        className="flex-1"
        style={{
          marginHorizontal: 4,
          paddingBottom: insets.bottom,
          backgroundColor: drawerColor,
          borderTopLeftRadius: 28,
          borderTopRightRadius: 28,
          overflow: "hidden",
        }}
      >
        {listItems.length === 0 ? (
          <View className="flex-1 items-center justify-center">{listEmpty}</View>
        ) : (
          <SessionListRowProvider visible={props.visible} scope={view.scope}>
          <SwipeableScrollGateProvider enabled={swipeEnabled}>
            <GestureDetector gesture={sidebarScrollGesture}>
              <AnimatedLegendList
                itemLayoutAnimation={THREAD_LIST_ROW_LAYOUT}
                onLoad={settleLaunchSplashHomeRows}
                ref={listRef}
                data={listItems}
                drawDistance={500}
                estimatedItemSize={64}
                extraData={view.extraData}
                getItemType={sessionListItemType}
                keyExtractor={sessionListItemKey}
                renderItem={view.renderItem}
                contentContainerStyle={{
                  paddingBottom: floatingTabsEnabled
                    ? FLOATING_TABS.bottom + FLOATING_TABS.edge + fabSize
                    : Math.max(insets.bottom, 16) + fabClearance - insets.bottom,
                  paddingTop: 6,
                }}
                keyboardDismissMode="on-drag"
                keyboardShouldPersistTaps="handled"
                {...scrollGateHandlers}
                recycleItems
                scrollEventThrottle={16}
                showsVerticalScrollIndicator={false}
                style={styles.threadList}
                ListEmptyComponent={listEmpty}
              />
            </GestureDetector>
          </SwipeableScrollGateProvider>
          </SessionListRowProvider>
        )}
      </View>
      {header}
      <ThreadUndoNotice visible={props.visible} />
    </View>
  );
}

const styles = StyleSheet.create({
  threadList: {
    flex: 1,
  },
  threadListContent: {
    paddingHorizontal: 8,
  },
});
