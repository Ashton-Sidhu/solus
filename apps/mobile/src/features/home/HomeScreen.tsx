import { SessionListTour } from "../onboarding/WorkspaceTour";
import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import type { HostRow } from "@solus-mobile/features/workspace/host-rows";
import { useGT, useMessages } from "gt-react-native";

import { useContentTopInset } from "../../components/ui/useBarInset";
import { usePaneRole } from "../../components/ui/Pane";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import { THREAD_LIST_ROW_LAYOUT } from "../threads/threadListAnimations";
import {
  use,
  useEffect,
  useLayoutEffect,
  useRef,
  useState,
  type ComponentProps,
} from "react";
import {
  Platform,
  ScrollView,
  useWindowDimensions,
  View,
  type ViewInstance,
  type ScrollViewProps,
  type GestureResponderEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import { NativeScrollViewMarker as ScrollViewMarker } from "../../native/NativeScrollViewMarker";
import { GestureDetector, useNativeGesture } from "react-native-gesture-handler";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { cn } from "../../lib/cn";
import {
  ANDROID_READING_MAX_WIDTH,
  deriveCenteredContentHorizontalPadding,
} from "../../lib/layout";
import { EmptyState } from "../../components/ui/EmptyState";
import { FloatingActionButton } from "../../components/ui/FloatingActionButton";
import type { HostsSummary } from "@solus-mobile/features/workspace/hosts-state";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { nativeHeaderScrollEdgeEffects } from "../../native/scrollEdgeEffects";
import {
  useNativeColumnLayoutMetrics,
  useNativeLayoutMetrics,
} from "../../native/native-layout-metrics";
import { useWorkspaceListEmptyTopInset } from "../layout/workspace/workspace-list-insets";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useSearchScrollRestoration } from "../layout/workspace/useSearchScrollRestoration";
import type { PendingDraftTask } from "./pending-draft-tasks";
import { SessionListRowProvider } from "../threads/session-list-row-scope";
import {
  sessionListItemKey,
  sessionListItemType,
  useHasListedSession,
  useSessionListView,
  type SessionListViewItem,
} from "../threads/session-list-view";
import { useOpenSessionPullRequests } from "../threads/use-open-thread-pull-requests";
import { useDisplayedSessionList } from "./home-list-options";
import type { ListFolderFilterOption, ListFolderScope } from "./list-folder-filter";
import { createSwipeRowActivation } from "./swipe-row-activation";
import { SwipeableScrollGateProvider, useSwipeableScrollGate } from "./thread-swipe-actions";
import { useFabScroll } from "./FabScrollContext";
import { holdLaunchSplashForHomeRows, settleLaunchSplashHomeRows } from "./home-launch-splash";
import { useFirstLayoutItems } from "./first-layout-items";
import { markStart } from "@solus-mobile/lib/start-trace";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { ThreadListFilters } from "./ThreadListFilters";
import { deriveHomeEmptyState } from "./home-empty-state";

interface HomeScreenProps {
  readonly visible: boolean;
  readonly hostsSummary: HostsSummary;
  readonly folderCount: number;
  readonly hosts: ReadonlyArray<Pick<HostRow, "hostId" | "label">>;
  readonly folderGroups: ReadonlyArray<ListFolderFilterOption>;
  readonly folderScope: ListFolderScope | null;
  readonly pendingTasks: ReadonlyArray<PendingDraftTask>;
  readonly searchQuery: string;
  readonly selectedHostId: string | null;
  readonly onHostChange: (hostId: string | null) => void;
  readonly onFolderGroupChange: (key: string | null) => void;
  readonly onAddConnection: () => void;
  readonly onSelectSession: (row: SessionRow) => void;
  readonly onSelectPendingTask: (pendingTask: PendingDraftTask) => void;
  readonly onDeletePendingTask: (pendingTask: PendingDraftTask) => void;
  readonly onNewSessionOnBranch: (row: SessionRow) => void;
}

const ESTIMATED_THREAD_LIST_V2_ROW_HEIGHT = 72;

const THREAD_LIST_V2_DRAW_DISTANCE = 1_000;

function HomeTopContentSpacer() {
  return <View className="h-4" />;
}

function HomeScrollView(props: ComponentProps<typeof ScrollView>) {
  const primaryColumn = use(NativePrimaryColumnContext);
  const sidebarSurface = usePaneRole() === "sidebar" && primaryColumn !== null;
  if (Platform.OS !== "ios") return <ScrollView {...props} />;

  return (
    <ScrollViewMarker
      style={{ flex: 1 }}
      scrollEdgeEffects={{
        ...nativeHeaderScrollEdgeEffects(Platform.OS, Platform.Version),
        top: Number.parseInt(String(Platform.Version), 10) >= 27 ? "automatic" : "soft",
      }}
    >
      <ScrollView
        {...props}
        className={cn(props.className, sidebarSurface ? "bg-drawer" : "bg-screen")}
      />
    </ScrollViewMarker>
  );
}

function renderHomeScrollView(props: ScrollViewProps) {
  return <HomeScrollView {...props} />;
}

export function HomeScreen(props: HomeScreenProps) {
  const gt = useGT();
  const m = useMessages();
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const workspace = useWorkspaceTabs();
  const [initialScrollOffset] = useState(() => workspace?.getScrollOffset("threads") ?? 0);
  const primaryColumn = use(NativePrimaryColumnContext);
  const sidebarSurface = usePaneRole() === "sidebar" && primaryColumn !== null;
  const contentBackground = sidebarSurface ? "bg-drawer" : "bg-screen";
  const containerClassName = cn(
    "flex-1",
    Platform.OS === "android" ? "bg-header" : contentBackground,
  );
  const columnMetrics = useNativeColumnLayoutMetrics();
  const fullSwipeWidth = primaryColumn && columnMetrics ? columnMetrics.width - 20 : undefined;
  const homeScrollGesture = useNativeGesture();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const emptyTopInset = useWorkspaceListEmptyTopInset();
  const { fabClearance } = useAndroidControlSizing();
  const screenMetrics = useNativeLayoutMetrics();
  const contentSideInsets = usesNativeWorkspaceColumns
    ? (columnMetrics ?? screenMetrics)?.safeArea
    : undefined;
  const { width: windowWidth } = useWindowDimensions();
  const androidListGutter =
    Platform.OS === "android"
      ? deriveCenteredContentHorizontalPadding({
          viewportWidth: windowWidth,
          maxContentWidth: ANDROID_READING_MAX_WIDTH,
          minimumPadding: 0,
        })
      : 0;
  const iosBottomClearance = Math.max(
    columnMetrics?.safeArea.bottom ?? insets.bottom,
    24,
    workspace?.bottomClearance ?? 0,
  );
  const openSessionPullRequests = useOpenSessionPullRequests();
  const view = useSessionListView({
    visible: props.visible,
    pane: sidebarSurface ? "sidebar" : "screen",
    hostId: props.selectedHostId,
    folderScope: props.folderScope,
    searchQuery: props.searchQuery,
    openScopedKey: primaryColumn?.selectedThreadKey ?? null,
    pendingTasks: props.pendingTasks,
    fullSwipeWidth,
    simultaneousSwipeGesture: homeScrollGesture,
    onSelectSession: props.onSelectSession,
    onNewSessionOnBranch: props.onNewSessionOnBranch,
    onOpenPullRequests: openSessionPullRequests,
    onSelectPendingTask: props.onSelectPendingTask,
    onDeletePendingTask: props.onDeletePendingTask,
  });
  const { answer, items: listViewItems, search } = view;
  const onFabScroll = useFabScroll();
  const listRef = useRef<LegendListRef>(null);
  const searchMode = workspace?.state.tabs.threads.searchMode;
  const restoredOffset = workspace?.state.tabs.threads.scrollOffset;
  useSearchScrollRestoration(searchMode, () => {
    if (restoredOffset === undefined) return;
    void listRef.current?.scrollToOffset({
      offset: restoredOffset - contentTopInset,
      animated: false,
    });
  });
  const [swipeRowActivation] = useState(createSwipeRowActivation);
  const activateVisibleRows = (rows: ReadonlyArray<SessionListViewItem>) => {
    const state = listRef.current?.getState();
    if (state === undefined || !(state.end >= 0)) return;
    swipeRowActivation.activate(
      rows.slice(Math.max(0, state.start - 2), state.end + 3).map((row) => row.key),
    );
  };
  const activationTimerRef = useRef<ReturnType<typeof setTimeout> | undefined>(undefined);
  useEffect(() => () => clearTimeout(activationTimerRef.current), []);
  const handleListScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    onFabScroll?.(event);
    if (workspace)
      workspace.recordScrollOffset(
        "threads",
        Math.max(0, event.nativeEvent.contentOffset.y + contentTopInset),
      );
    clearTimeout(activationTimerRef.current);
    activationTimerRef.current = setTimeout(
      () => activateVisibleRows(listRef.current?.getState().data ?? []),
      200,
    );
  };
  const trackListTouches = (event: GestureResponderEvent, started: boolean) => {
    const { changedTouches, touches } = event.nativeEvent;
    swipeRowActivation.trackTouches(
      started ? changedTouches.map((touch) => String(touch.identifier)) : [],
      touches.map((touch) => String(touch.identifier)),
    );
  };
  const { swipeEnabled, scrollGateHandlers } = useSwipeableScrollGate({
    onScroll: handleListScroll,
    onScrollBeginDrag: view.closeOpenSwipeable,
  });

  const hasSearchQuery = props.searchQuery.trim().length > 0;
  useDisplayedSessionList("home", view.readItems, props.visible);
  const [firstLayoutDone, setFirstLayoutDone] = useState(false);
  const listItems = useFirstLayoutItems(listViewItems, firstLayoutDone);
  useEffect(() => markStart(`rows_changed:${listViewItems.length}`), [listViewItems]);
  useEffect(() => {
    if (swipeEnabled) activateVisibleRows(listViewItems);
  }, [activateVisibleRows, swipeEnabled, listViewItems]);

  const hasListedSession = useHasListedSession(props.visible);
  const hasAnyThreads =
    hasListedSession || props.pendingTasks.length > 0 || answer.settledCount > 0;
  const hasRowsToLayOut = props.visible && hasAnyThreads && listViewItems.length > 0;
  useLayoutEffect(() => {
    if (hasRowsToLayOut) markStart("home_rows");
    return hasRowsToLayOut ? holdLaunchSplashForHomeRows() : undefined;
  }, [hasRowsToLayOut]);
  const selectedHostLabel =
    props.selectedHostId === null
      ? null
      : (props.hosts.find((host) => host.hostId === props.selectedHostId)?.label ??
        "this environment");
  const emptyState = deriveHomeEmptyState(props.hostsSummary, props.folderCount, m);
  const rendersEmptyHomeView =
    !hasAnyThreads || (Platform.OS === "android" && listViewItems.length === 0);
  useEffect(() => {
    if (rendersEmptyHomeView) settleLaunchSplashHomeRows();
  }, [rendersEmptyHomeView]);

  const listAnchor = useRef<ViewInstance>(null);
  const tour = (
    <SessionListTour
      list={listRef}
      sidebar={sidebarSurface}
      anchor={listAnchor}
      hosts={props.hostsSummary}
      visible={props.visible}
      searchQuery={props.searchQuery}
      topInset={contentTopInset}
    />
  );

  if (!hasAnyThreads) {
    return (
      <View ref={listAnchor} collapsable={false} className={containerClassName}>
        {tour}
        <ScreenContent surface={sidebarSurface ? "drawer" : "screen"}>
          <View
            className={cn(
              "flex-1 items-center justify-center px-8",
              Platform.OS !== "android" && contentBackground,
            )}
            style={{
              paddingBottom:
                Platform.OS === "ios" ? iosBottomClearance : Math.max(insets.bottom, 24),
              paddingTop: emptyTopInset,
              paddingLeft: 32 + (contentSideInsets?.left ?? 0),
              paddingRight: 32 + (contentSideInsets?.right ?? 0),
            }}
          >
            <View className="w-full max-w-[430px]">
              <EmptyState
                title={emptyState.title}
                detail={emptyState.detail}
                actionLabel={emptyState.showsAddEnvironment ? gt("Add environment") : undefined}
                onAction={emptyState.showsAddEnvironment ? props.onAddConnection : undefined}
                action={
                  Platform.OS === "android" && emptyState.showsAddEnvironment ? (
                    <FloatingActionButton
                      label={gt("Add environment")}
                      icon="plus"
                      variant="extended"
                      tone="primary"
                      onPress={props.onAddConnection}
                    />
                  ) : undefined
                }
                variant="plain"
              />
              {emptyState.loading ? (
                <View className="mt-4 items-center">
                  <AppActivityIndicator colorClassName="accent-icon-muted" />
                </View>
              ) : null}
            </View>
          </View>
        </ScreenContent>
      </View>
    );
  }

  const listHeader = Platform.OS === "ios" ? undefined : <HomeTopContentSpacer />;
  const v2ListHeader = (
    <>
      {listHeader}
      {Platform.OS === "ios" && workspace ? (
        <ThreadListFilters
          gutter={sidebarSurface ? 8 : 0}
          hosts={props.hosts}
          folderGroups={props.folderGroups}
          selectedHostId={props.selectedHostId}
          selectedFolderGroupKey={props.folderScope?.key ?? null}
          onHostChange={props.onHostChange}
          onFolderGroupChange={props.onFolderGroupChange}
        />
      ) : null}
    </>
  );

  const v2ListEmpty =
    hasSearchQuery && search.isPending ? (
      <EmptyState
        title={gt("Searching thread messages…")}
        detail={gt('Looking for "{query}" in messages.', { query: props.searchQuery })}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : hasSearchQuery && search.hasFailed ? (
      <EmptyState
        title={gt("Search failed")}
        detail={gt('Couldn\'t search messages for "{query}". Change the search to try again.', {
          query: props.searchQuery,
        })}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : hasSearchQuery ? (
      <EmptyState
        title={gt("No results")}
        detail={gt('No threads matching "{query}".', { query: props.searchQuery })}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : props.folderScope !== null ? (
      <EmptyState
        title={gt("No threads in {name}", { name: props.folderScope.title })}
        detail={gt("Choose another project or create a new task.")}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : selectedHostLabel ? (
      <EmptyState
        title={gt("No threads in {name}", { name: selectedHostLabel })}
        detail={gt("Choose another environment or create a new task.")}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    ) : (
      <EmptyState
        title={gt("No threads yet")}
        detail={gt("Create a task to start a new coding session.")}
        variant={Platform.OS === "android" ? "plain" : undefined}
      />
    );

  if (Platform.OS === "android" && listViewItems.length === 0) {
    return (
      <ScreenContent surface="screen">
        <View
          className="flex-1 items-center justify-center px-4"
          style={{ paddingBottom: insets.bottom }}
        >
          {v2ListEmpty}
        </View>
      </ScreenContent>
    );
  }

  return (
    <View ref={listAnchor} collapsable={false} className={containerClassName}>
      {tour}
      <ScreenContent surface="screen">
        <View className={cn("flex-1", Platform.OS !== "android" && contentBackground)}>
          <SessionListRowProvider visible={props.visible} scope={view.scope}>
            <SwipeableScrollGateProvider enabled={swipeEnabled} activation={swipeRowActivation}>
              <GestureDetector gesture={homeScrollGesture}>
                <AnimatedLegendList
                  itemLayoutAnimation={
                    firstLayoutDone && !props.hostsSummary.isSessionListPending
                      ? THREAD_LIST_ROW_LAYOUT
                      : undefined
                  }
                  ref={listRef}
                  onLoad={() => {
                    markStart("list_loaded");
                    settleLaunchSplashHomeRows();
                    setFirstLayoutDone(true);
                    activateVisibleRows(listItems);
                  }}
                  onTouchStart={(event) => trackListTouches(event, true)}
                  onTouchEnd={(event) => trackListTouches(event, false)}
                  onTouchCancel={(event) => trackListTouches(event, false)}
                  renderScrollComponent={Platform.OS === "ios" ? renderHomeScrollView : undefined}
                  data={listItems}
                  renderItem={view.renderItem}
                  keyExtractor={sessionListItemKey}
                  getItemType={sessionListItemType}
                  estimatedItemSize={ESTIMATED_THREAD_LIST_V2_ROW_HEIGHT}
                  drawDistance={THREAD_LIST_V2_DRAW_DISTANCE}
                  recycleItems
                  extraData={view.extraData}
                  ListHeaderComponent={v2ListHeader}
                  ListHeaderComponentStyle={{ zIndex: 1 }}
                  ListEmptyComponent={v2ListEmpty}
                  style={{ flex: 1 }}
                  automaticallyAdjustsScrollIndicatorInsets={Platform.OS === "ios"}
                  contentInsetAdjustmentBehavior="never"
                  contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
                  initialScrollOffset={
                    initialScrollOffset > 0 ? initialScrollOffset - contentTopInset : undefined
                  }
                  showsVerticalScrollIndicator={false}
                  keyboardDismissMode="on-drag"
                  keyboardShouldPersistTaps="handled"
                  {...scrollGateHandlers}
                  scrollEventThrottle={16}
                  contentContainerStyle={{
                    paddingLeft:
                      (contentSideInsets?.left ?? 0) + (sidebarSurface ? 8 : 0) + androidListGutter,
                    paddingRight:
                      (contentSideInsets?.right ?? 0) + (sidebarSurface ? 8 : 0) + androidListGutter,
                    paddingBottom:
                      Platform.OS === "ios"
                        ? iosBottomClearance
                        : (workspace?.bottomClearance ??
                          Math.max(insets.bottom, 16) +
                            (Platform.OS === "android" ? fabClearance : 88)),
                  }}
                />
              </GestureDetector>
            </SwipeableScrollGateProvider>
          </SessionListRowProvider>
        </View>
      </ScreenContent>
    </View>
  );
}
