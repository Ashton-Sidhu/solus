import { useListened } from "@solus-mobile/app/app-context";
import {
  pullRequestHostQuery,
  pullRequestListFacets,
  pullRequestRowLabelColors,
  pullRequestSelectionKey,
  type PullRequestRow,
} from "@solus-mobile/features/prs/lib/pull-request-list";
import { isGithubAuthError } from "@solus-mobile/features/prs/lib/pr-presentation";
import type { PullRequestListFilter } from "@solus-mobile/features/prs/pull-request-directory";
import { resolvePullRequestListScope } from "@solus-mobile/features/workspace/list-preferences";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { projectIdFromScope, projectScopeKey } from "@solus/client-core/projects";
import { usePaneRole } from "../../components/ui/Pane";
import { Button } from "../../components/ui/Button";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useNavigation } from "@react-navigation/native";
import { useGT, useMessages } from "gt-react-native";
import { use, useMemo, useRef, useState, type ReactNode } from "react";
import { Keyboard, Platform, Pressable, View } from "react-native";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppText as Text } from "../../components/ui/AppText";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { SymbolView } from "../../components/ui/AppSymbol";
import { EmptyState } from "../../components/ui/EmptyState";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { usePullRequestProject } from "../../lib/project-folders";
import { solus } from "../../runtime";
import { PullRequestListRow } from "./PullRequestListRow";
import {
  PullRequestListFilters,
  usePullRequestListFilters,
  type PullRequestFilterMenu,
} from "./PullRequestListFilters";
import { pullRequestSavedViewsPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { SavedViewsMenu } from "../layout/workspace/SavedViewsMenu";
import {
  pullRequestSavedViewScope,
  pullRequestViewMatches,
} from "./pullRequestSavedViews";
import { usePullRequestHosts, usePullRequestList } from "./usePullRequestList";
import { pullRequestRowParams, usePullRequestListActions } from "./usePullRequestListActions";
import { distinctIgnoringCase } from "./pullRequestList";
import { useDebouncedValue } from "../files/useDebouncedValue";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import { useSearchScrollRestoration } from "../layout/workspace/useSearchScrollRestoration";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";

const rowKey = (row: PullRequestRow) => pullRequestSelectionKey(row.hostId, row.pr);

function PullRequestListError(props: { readonly message: string }) {
  const [expanded, setExpanded] = useState(false);
  return (
    <Pressable
      accessibilityRole="button"
      accessibilityLabel={props.message}
      accessibilityState={{ expanded }}
      onPress={() => setExpanded((value) => !value)}
      onLongPress={() => undefined}
      className="min-h-11 flex-row items-center gap-3 px-4 py-2.5 active:opacity-70"
    >
      <SymbolView
        name="exclamationmark.triangle"
        size={18}
        tintColorClassName="accent-icon-muted"
      />
      <Text
        selectable={expanded}
        numberOfLines={expanded ? undefined : 1}
        ellipsizeMode="tail"
        className="min-w-0 flex-1 text-sm text-foreground-muted"
      >
        {props.message}
      </Text>
      <SymbolView
        name={expanded ? "chevron.up" : "chevron.down"}
        size={11}
        tintColorClassName="accent-icon-muted"
      />
    </Pressable>
  );
}

function PullRequestLoadFailure(props: {
  readonly hostId: string;
  readonly message: string;
  readonly error: Error;
  readonly onRetry: () => void;
}) {
  const gt = useGT();
  const navigation = useNavigation();
  return (
    <View className="px-8 py-12">
      <EmptyState
        variant="plain"
        title={gt("Couldn't load pull requests")}
        detail={props.message}
        action={
          <View className="gap-2">
            <Button fullWidth tone="primary" label={gt("Try again")} onPress={props.onRetry} />
            {isGithubAuthError(props.error.message) ? (
              <Button
                fullWidth
                label={gt("GitHub settings")}
                onPress={() =>
                  navigation.navigate("SettingsSourceControlProvider", {
                    environmentId: props.hostId,
                    kind: "github",
                  })
                }
              />
            ) : null}
          </View>
        }
      />
    </View>
  );
}

export function PullRequestsScreen(
  props: {
    readonly sidebar?: boolean;
    readonly selectedPullRequestKey?: string | null;
    readonly renderFrame?: (filters: PullRequestFilterMenu | null, list: ReactNode) => ReactNode;
  } = {},
) {
  const navigation = useNavigation();
  const gt = useGT();
  const messages = useMessages();
  const primaryColumn = use(NativePrimaryColumnContext);
  const workspace = useWorkspaceTabs()!;
  const hosts = usePullRequestHosts();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const columnSafeBottom = useNativeColumnLayoutMetrics()?.safeArea.bottom;
  const bottomSafeArea =
    Platform.OS === "ios" ? (columnSafeBottom ?? insets.bottom) : insets.bottom;
  const listRef = useRef<LegendListRef>(null);
  const tab = workspace.state.tabs.pullRequests;
  const [initialScrollOffset] = useState(() => workspace.getScrollOffset("pullRequests"));
  useSearchScrollRestoration(tab.searchMode, () => {
    void listRef.current?.scrollToOffset({
      offset: tab.scrollOffset - contentTopInset,
      animated: false,
    });
  });
  const debouncedQuery = useDebouncedValue(tab.query.trim(), 180);
  const query = tab.searchMode === "resting" ? "" : debouncedQuery;
  const settings = solus.pullRequestListSettings;
  const preferences = useListened(settings.changes, settings.current);
  const solusProjectId = useListened(settings.changes, settings.solusProjectId);
  const selectDetail = useSelectWorkspaceDetail();
  const selectPullRequest = (row: PullRequestRow) => {
    Keyboard.dismiss();
    selectDetail({ name: "PullRequest", params: pullRequestRowParams(row) });
  };
  const hostIdsKey = hosts.map((host) => host.id).join("\n");
  const scope = useMemo(
    () => resolvePullRequestListScope(preferences, hostIdsKey ? hostIdsKey.split("\n") : []),
    [preferences, hostIdsKey],
  );
  const projectHosts = useMemo(
    () =>
      (hostIdsKey ? hostIdsKey.split("\n") : []).map((id) => ({
        environmentId: id,
        isEnabled: true,
      })),
    [hostIdsKey],
  );
  const project = usePullRequestProject(
    solusProjectId ? projectScopeKey(solusProjectId) : undefined,
    scope.hostId,
    projectHosts,
  );
  const hostIds = useMemo(
    () =>
      project.solusProjectId
        ? scope.hostIds.filter((hostId) => project.pathsByHost.has(hostId))
        : scope.hostIds,
    [scope.hostIds, project],
  );
  const foldersByHost = project.solusProjectId ? project.pathsByHost : null;
  const hostQuery = pullRequestHostQuery(query, preferences.filters);
  const filter = useMemo<PullRequestListFilter>(
    () => ({ state: preferences.state, query: hostQuery }),
    [preferences.state, hostQuery],
  );
  const connectedKey = hosts
    .filter((host) => host.isReady)
    .map((host) => host.id)
    .join("\n");
  const connectedHostIds = useMemo(() => new Set(connectedKey.split("\n")), [connectedKey]);
  const writableKey = hosts
    .filter((host) => host.isReady && host.mayWrite)
    .map((host) => host.id)
    .join("\n");
  const writableHostIds = useMemo(() => new Set(writableKey.split("\n")), [writableKey]);
  const result = usePullRequestList({
    hostIds,
    filter,
    controls: scope.controls,
    foldersByHost,
    connectedHostIds,
  });
  const refresh = () => {
    if (project.solusProjectId) void solus.projects.refreshMembers(project.solusProjectId);
    void result.refresh();
  };
  const connectedTargets = hostIds.filter((hostId) => connectedHostIds.has(hostId));
  const { actions, select, busyKey } = usePullRequestListActions(writableHostIds);
  const paneRole = usePaneRole();
  const [showRowDetails, setShowRowDetails] = useState(false);
  const sidebar = props.sidebar === true || (primaryColumn !== null && paneRole === "sidebar");
  const selectedKey = props.selectedPullRequestKey ?? primaryColumn?.selectedPullRequestKey;
  const entries = result.shownRows;
  const facets = useMemo(
    () => ({ ...pullRequestListFacets(result.rows), labelColors: pullRequestRowLabelColors(result.rows) }),
    [result.rows],
  );
  const filterScope = JSON.stringify([hostIds, preferences.project, solusProjectId]);
  const [knownFacets, setKnownFacets] = useState({ filterScope, source: facets, ...facets });
  const currentFacets = knownFacets.filterScope === filterScope ? knownFacets : facets;
  if (knownFacets.filterScope !== filterScope || knownFacets.source !== facets) {
    setKnownFacets((previous) => ({
      source: facets,
      filterScope,
      authors: distinctIgnoringCase([
        ...(previous.filterScope === filterScope ? previous.authors : []),
        ...facets.authors,
      ]).sort(),
      labels: distinctIgnoringCase([
        ...(previous.filterScope === filterScope ? previous.labels : []),
        ...facets.labels,
      ]).sort(),
      labelColors: {
        ...facets.labelColors,
        ...(previous.filterScope === filterScope ? previous.labelColors : {}),
      },
    }));
  }
  const labelColors = currentFacets.labelColors;
  const hostLabel = (hostId: string) =>
    hosts.find((host) => host.id === hostId)?.label ??
    gt("Environment", { $context: "fallback name for a server" });
  const multipleHosts = hosts.length > 1;
  const folderChoices = result.folders.map((folder) => ({
    id: JSON.stringify([folder.hostId, folder.projectPath]),
    title: multipleHosts ? `${folder.folderName} (${hostLabel(folder.hostId)})` : folder.folderName,
  }));
  const projectChoices = project.choices.map((choice) => ({
    id: JSON.stringify(["", projectIdFromScope(choice.id) ?? ""]),
    title: choice.title,
  }));
  const filters = usePullRequestListFilters({
    hosts,
    value: preferences,
    solusProjectId,
    onChange: (next, nextProjectId) => {
      settings.set(next, nextProjectId);
      void listRef.current?.scrollToOffset({
        offset: -contentTopInset,
        animated: false,
      });
    },
    authors: currentFacets.authors,
    labels: currentFacets.labels,
    labelColors,
    projects: [...folderChoices, ...projectChoices],
    onSearch: (kind) =>
      navigation.navigate("PullRequestFilterSearch", {
        kind,
        folders: result.folders.map(({ hostId, projectPath }) => ({ hostId, projectPath })),
        suggestions: currentFacets[kind],
        labelColors,
      }),
  });
  const { listFailure } = result;
  const failureMessage = (failure: (typeof result.failures)[number]) =>
    `${hostLabel(failure.hostId)}: ${errorDisplayMessage(failure.error, messages) ?? failure.error.message}`;
  const notices = [
    ...result.notices.map(
      (notice) => `${notice.folderName} (${hostLabel(notice.hostId)}): ${notice.message}`,
    ),
    ...result.failures.map(failureMessage),
    ...project.errors.map(({ hostId, message }) => `${hostLabel(hostId)}: ${message}`),
  ];
  const maintainVisiblePosition = {
    data: tab.searchMode === "resting",
    shouldRestorePosition: () => workspace.getScrollOffset("pullRequests") > 0,
  };
  const renderPullRequest = ({ item }: { readonly item: PullRequestRow }) => (
    <PullRequestListRow
      item={item}
      onSelect={selectPullRequest}
      getActions={actions}
      onAction={select}
      busy={busyKey === rowKey(item)}
      selected={selectedKey === rowKey(item)}
      sidebar={sidebar}
      showDetails={showRowDetails}
    />
  );
  const list = (
    <View
      className={sidebar ? "flex-1 bg-drawer" : "flex-1 bg-screen"}
      onLayout={({ nativeEvent }) => setShowRowDetails(nativeEvent.layout.width >= 540)}
    >
      <LegendList
        ref={listRef}
        data={entries}
        extraData={`${selectedKey}:${busyKey}:${showRowDetails}`}
        keyExtractor={rowKey}
        estimatedItemSize={65}
        drawDistance={1_000}
        maintainVisibleContentPosition={maintainVisiblePosition}
        onEndReached={() => void result.loadMore()}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            refreshing={result.isRefreshing || project.loading}
            onRefresh={refresh}
            progressViewOffset={Platform.OS === "ios" ? 60 : undefined}
          />
        }
        alwaysBounceVertical
        showsVerticalScrollIndicator={Platform.OS !== "android"}
        recycleItems
        renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
        contentInsetAdjustmentBehavior="never"
        contentInset={Platform.OS === "ios" ? { top: contentTopInset } : undefined}
        initialScrollOffset={
          initialScrollOffset > 0 ? initialScrollOffset - contentTopInset : undefined
        }
        contentContainerStyle={{
          paddingBottom: Math.max(bottomSafeArea, workspace.bottomClearance),
        }}
        onScroll={(event) => {
          workspace.recordScrollOffset(
            "pullRequests",
            Math.max(0, event.nativeEvent.contentOffset.y + contentTopInset),
          );
        }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        renderItem={renderPullRequest}
        ListHeaderComponentStyle={{ zIndex: 1 }}
        ListHeaderComponent={
          <>
            <PullRequestListFilters
              sidebar={sidebar}
              savedViewsMenu={
                <SavedViewsMenu
                  field={pullRequestSavedViewsPreference}
                  list="pullRequest"
                  suggestedName={
                    preferences.involvement === "reviewing" ? gt("PRs Requesting My Review") : ""
                  }
                  matches={pullRequestViewMatches}
                  scope={pullRequestSavedViewScope(
                    preferences,
                    solusProjectId,
                    tab.searchMode === "resting" ? "" : tab.query,
                  )}
                  onApply={(view) => {
                    settings.set(view.list, view.projectId);
                    workspace.dispatch(
                      view.query.trim()
                        ? { type: "search", tab: "pullRequests" }
                        : { type: "cancel", tab: "pullRequests", scrollToTop: true },
                    );
                    workspace.dispatch({
                      type: "query",
                      tab: "pullRequests",
                      query: view.query.trim(),
                    });
                    void listRef.current?.scrollToOffset({
                      offset: Platform.OS === "ios" ? -insets.top : 0,
                      animated: false,
                    });
                  }}
                />
              }
              filters={filters}
            />
            {notices.map((notice) => (
              <PullRequestListError key={notice} message={notice} />
            ))}
          </>
        }
        ListFooterComponent={
          result.loadingMore ? (
            <View className="items-center py-5">
              <AppActivityIndicator
                colorClassName="accent-icon"
                accessibilityLabel={gt("Loading more pull requests")}
              />
            </View>
          ) : result.loadMoreError ? (
            <View className="items-center gap-2 px-8 py-4">
              <Text className="text-xs text-foreground-muted">
                {errorDisplayMessage(result.loadMoreError, messages) ??
                  gt("Couldn't load more pull requests.")}
              </Text>
              <Button
                label={gt("Try again")}
                accessibilityLabel={gt("Retry loading more pull requests")}
                onPress={() => void result.loadMore(true)}
              />
            </View>
          ) : result.hasMore ? (
            <View className="items-center py-4">
              <Button
                label={gt("Load more")}
                accessibilityLabel={gt("Load more pull requests")}
                onPress={() => void result.loadMore()}
              />
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          project.loading || (result.isPending && connectedTargets.length > 0) ? (
            <View className="items-center py-12">
              <AppActivityIndicator colorClassName="accent-icon" />
            </View>
          ) : listFailure ? (
            <PullRequestLoadFailure
              hostId={listFailure.hostId}
              message={failureMessage(listFailure)}
              error={listFailure.error}
              onRetry={refresh}
            />
          ) : (
            <View className="px-8 py-12">
              <EmptyState
                title={
                  !result.hasPage && project.errors.length
                    ? gt("Couldn't load pull requests")
                    : project.solusProjectId
                      ? !project.exists
                        ? gt("Project unavailable")
                        : !project.hasReachableHost
                          ? gt("No project hosts are connected")
                          : query
                            ? gt("No results")
                            : gt("No matching pull requests")
                      : hostIds.length && connectedTargets.length === 0
                        ? gt("Environment offline")
                        : hostIds.length
                          ? query
                            ? gt("No results")
                            : gt("No matching pull requests")
                          : gt("Connect an environment")
                }
                detail={
                  project.solusProjectId
                    ? gt("Pull requests from the selected project's repositories appear here.")
                    : hostIds.length && connectedTargets.length === 0
                      ? gt("Reconnect to load pull requests that aren't saved on this device.")
                      : hostIds.length
                        ? gt("Pull requests from the selected environments' projects appear here.")
                        : gt("Add an environment in Settings to browse its pull requests.")
                }
                variant="plain"
              />
            </View>
          )
        }
      />
    </View>
  );
  return props.renderFrame ? props.renderFrame(filters.headerMenu, list) : list;
}
