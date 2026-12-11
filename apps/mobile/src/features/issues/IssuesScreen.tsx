import { LegendList, type LegendListRef } from "@legendapp/list/react-native";
import { useNavigation } from "@react-navigation/native";
import { useListened } from "@solus-mobile/app/app-context";
import {
  issueSearchQuery,
  issueSourceNotices,
  listedIssues,
  nextSourceToContinue,
  NO_ISSUE_FILTERS,
  type HostIssues,
  type IssueRow,
  type IssueSort,
  type IssueStateFilter,
} from "@solus-mobile/features/issues/lib/issue-list";
import { useHostQueryStates } from "@solus-mobile/app/use-host-query";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { shownValue, type LoadState } from "@solus-mobile/lib/host-query";
import type { TaskInvolvement } from "@solus/contracts/task-data";
import type { IssueList, IssueSummary } from "@solus/contracts/task-types";
import { msg, useGT, useMessages } from "gt-react-native";
import { use, useMemo, useRef, useState, type ReactNode } from "react";
import { Keyboard, Platform, ScrollView, View } from "react-native";
import { useSafeAreaInsets } from "react-native-safe-area-context";

import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { AppText as Text, AppTextInput } from "../../components/ui/AppText";
import { Button } from "../../components/ui/Button";
import { Chip } from "../../components/ui/Chip";
import { EmptyState } from "../../components/ui/EmptyState";
import { usePaneRole } from "../../components/ui/Pane";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { useContentTopInset } from "../../components/ui/useBarInset";
import type { MessageResolver } from "../../i18n/messages";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { NativePrimaryColumnContext } from "../../native/v5-workspace-context";
import { solus } from "../../runtime";
import { useDebouncedValue } from "../files/useDebouncedValue";
import { ListFilterMenu } from "../layout/workspace/ListFilterMenu";
import { issueSavedViewsPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { SavedViewsMenu } from "../layout/workspace/SavedViewsMenu";
import { useSearchScrollRestoration } from "../layout/workspace/useSearchScrollRestoration";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useWorkspaceTabs } from "../layout/workspace/WorkspaceTabsContext";
import type { PullRequestFilterMenu } from "../pull-requests/PullRequestListFilters";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { IssueListRow } from "./IssueListRow";
import { externalIssueParams, listedIssueParams } from "./issueParams";
import { useIssueHosts } from "./issuePresentation";
import { issueViewMatches } from "./issueSavedViews";

const STATES = {
  open: msg("Open", { $context: "issue state" }),
  closed: msg("Closed", { $context: "issue state" }),
  all: msg("All states"),
} as const satisfies Record<IssueStateFilter, string>;
const INVOLVEMENT = {
  all: msg("Everyone", { $context: "issue filter" }),
  assigned: msg("Assigned to you"),
  authored: msg("Opened by you"),
  mentioned: msg("Mentioning you"),
} as const satisfies Record<TaskInvolvement, string>;
const SORTS = {
  updated: msg("Recently updated"),
  created: msg("Newest", { $context: "sort order" }),
} as const satisfies Record<IssueSort, string>;
const FILTER_ROW_STYLE =
  Platform.OS === "android"
    ? { paddingHorizontal: 12, paddingTop: 12, paddingBottom: 8, gap: 8 }
    : { paddingHorizontal: 16, paddingTop: 2, paddingBottom: 10, gap: 8 };
const NO_TASKS: readonly IssueSummary[] = [];

function choices<Value extends string>(
  options: Readonly<Record<Value, string>>,
  selected: Value,
  resolve: MessageResolver,
  field?: string,
) {
  return (Object.entries(options) as Array<[Value, string]>).map(([id, title]) => ({
    id: field ? `${field}:${id}` : id,
    title: resolve(title),
    state: id === selected ? ("on" as const) : ("off" as const),
  }));
}

const rowKey = (row: IssueRow) => row.key;

export function IssuesScreen(
  props: {
    readonly sidebar?: boolean;
    readonly selectedIssueKey?: string | null;
    readonly renderFrame?: (filters: PullRequestFilterMenu | null, list: ReactNode) => ReactNode;
  } = {},
) {
  const gt = useGT();
  const messages = useMessages();
  const primaryColumn = use(NativePrimaryColumnContext);
  const workspace = useWorkspaceTabs()!;
  const hosts = useIssueHosts();
  const insets = useSafeAreaInsets();
  const contentTopInset = useContentTopInset();
  const columnSafeBottom = useNativeColumnLayoutMetrics()?.safeArea.bottom;
  const bottomSafeArea =
    Platform.OS === "ios" ? (columnSafeBottom ?? insets.bottom) : insets.bottom;
  const listRef = useRef<LegendListRef>(null);
  const tab = workspace.state.tabs.issues;
  const [initialScrollOffset] = useState(() => workspace.getScrollOffset("issues"));
  useSearchScrollRestoration(tab.searchMode, () => {
    void listRef.current?.scrollToOffset({
      offset: tab.scrollOffset - contentTopInset,
      animated: false,
    });
  });
  const debouncedQuery = useDebouncedValue(issueSearchQuery(tab.query), 300);
  const query = tab.searchMode === "resting" ? "" : debouncedQuery;
  const [state, setState] = useState<IssueStateFilter>("open");
  const [planningStatus, setPlanningStatus] = useState<string | null>(null);
  const selectState = (state: IssueStateFilter) => {
    setState(state);
    setPlanningStatus(null);
  };
  const [involvement, setInvolvement] = useState<TaskInvolvement>("all");
  const navigation = useNavigation();
  const { labels, assignee } = useListened(solus.issues.changes, solus.issues.filters);
  const { themeAppearance } = useAppearancePreferences();
  const [sort, setSort] = useState<IssueSort>("updated");
  const connected = useMemo(() => hosts.filter((host) => host.isReady), [hosts]);
  const [openingUrl, setOpeningUrl] = useState(false);
  const [issueUrl, setIssueUrl] = useState("");
  const [issueHostId, setIssueHostId] = useState<string | null>(null);
  const urlHosts = connected.filter((host) => host.mayWrite);
  const issueHost = urlHosts.find((host) => host.id === issueHostId) ?? urlHosts[0];
  const address = URL.canParse(issueUrl.trim()) ? new URL(issueUrl.trim()) : null;
  const canOpenUrl =
    !!issueHost &&
    address?.protocol === "https:" &&
    !address.username &&
    !address.password &&
    !address.port;

  const sources = useListened(solus.personal.changes, () => solus.personal.current().issueSources);
  const isHostSearch = sources.length > 0 && (query !== "" || involvement !== "all");
  const lists = useHostQueryStates(
    solus.issues.list,
    isHostSearch ? [] : connected.map((host) => solus.issues.list.key(host.id, { sources })),
  );
  const found = useHostQueryStates(
    solus.issues.search,
    isHostSearch
      ? connected.map((host) => solus.issues.search.key(host.id, { sources, query, involvement }))
      : [],
  );
  const reads: readonly LoadState<IssueSummary[] | IssueList>[] = isHostSearch ? found : lists;
  const assigneeLogin = assignee?.login ?? null;
  const { rows, planningStatuses } = useMemo(() => {
    const answers: HostIssues[] = connected.map((host, index) => {
      const hits = found[index];
      const list = lists[index];
      const tasks = hits
        ? shownValue(hits)
        : list && involvement === "all"
          ? shownValue(list)?.tasks
          : null;
      return { hostId: host.id, tasks: tasks ?? NO_TASKS };
    });
    return listedIssues(answers, {
      state,
      planningStatus,
      sort,
      labels,
      assignee: assigneeLogin,
      query,
    });
  }, [connected, found, lists, involvement, state, planningStatus, sort, labels, assigneeLogin, query]);
  const isLoading = reads.some((read) => read.kind !== "failed" && shownValue(read) === null);
  const failure = reads.find((read) => read.kind === "failed");
  const listError = failure
    ? (errorDisplayMessage(failure.error, messages) ?? gt("Couldn't load issues"))
    : null;

  const continuable = connected.filter((host, index) => {
    const list = lists[index];
    return list !== undefined && nextSourceToContinue(shownValue(list)) !== null;
  });
  const isLoadingMore = useListened(solus.issues.changes, () =>
    connected.some((host) => solus.issues.isContinuing(host.id)),
  );
  const moreFailure = useListened(
    solus.issues.changes,
    () =>
      connected.map((host) => solus.issues.continueErrorOf(host.id)).find((error) => error) ?? null,
  );
  const loadMore = (isRetry = false) => {
    if (moreFailure && !isRetry) return;
    for (const host of continuable) void solus.issues.loadMore(host.id, { sources });
  };
  const [isRefreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    setRefreshing(true);
    await Promise.all(
      connected.map((host) =>
        isHostSearch
          ? solus.issues.search.refresh(
              solus.issues.search.key(host.id, { sources, query, involvement }),
            )
          : solus.issues.refresh(host.id, { sources }),
      ),
    );
    setRefreshing(false);
  };

  const planningStatusActions = [
    {
      id: "status",
      title: gt("All planning statuses"),
      state: planningStatus === null ? ("on" as const) : ("off" as const),
    },
    ...planningStatuses.map((name) => ({
      id: `status:${name}`,
      title: name,
      state: name === planningStatus ? ("on" as const) : ("off" as const),
    })),
  ];
  const notices = [
    ...new Set([
      ...(rows.length > 0 && listError ? [listError] : []),
      ...lists.flatMap((list) =>
        issueSourceNotices(shownValue(list)?.sources).flatMap((notice) =>
          notice.message === null ? [] : [`${notice.label}: ${notice.message}`],
        ),
      ),
    ]),
  ];

  const paneRole = usePaneRole();
  const sidebar = props.sidebar === true || (primaryColumn !== null && paneRole === "sidebar");
  const selectedKey = props.selectedIssueKey ?? primaryColumn?.selectedIssueKey;
  const selectDetail = useSelectWorkspaceDetail();
  const selectIssue = (row: IssueRow) => {
    Keyboard.dismiss();
    selectDetail({ name: "Issue", params: listedIssueParams(row.hostId, row.task) });
  };
  const openIssueUrl = () => {
    if (!canOpenUrl || !address || !issueHost) return;
    Keyboard.dismiss();
    setOpeningUrl(false);
    setIssueUrl("");
    selectDetail({ name: "Issue", params: externalIssueParams(issueHost.id, address) });
  };
  const scrollToTop = () =>
    void listRef.current?.scrollToOffset({ offset: -contentTopInset, animated: false });

  const customized =
    state !== "open" ||
    planningStatus !== null ||
    involvement !== "all" ||
    sort !== "updated" ||
    labels.length > 0 ||
    assignee !== null;
  const headerMenu: PullRequestFilterMenu | null =
    Platform.OS === "android"
      ? {
          actions: [
            {
              id: "state",
              title: gt("State", { $context: "issue state filter" }),
              subactions: choices(STATES, state, messages, "state"),
            },
            ...(planningStatuses.length || planningStatus !== null ? [{
              id: "planningStatus",
              title: gt("Planning status"),
              subactions: planningStatusActions,
            }] : []),
            {
              id: "involvement",
              title: gt("Involvement"),
              subactions: choices(INVOLVEMENT, involvement, messages, "involvement"),
            },
            {
              id: "labels",
              title:
                labels.length === 0
                  ? gt("Labels…")
                  : gt("Labels ({count})…", { count: labels.length }),
            },
            {
              id: "assignee",
              title:
                assignee === null
                  ? gt("Assignee…")
                  : gt("Assignee: {name}…", { name: assignee.name ?? assignee.login }),
            },
            {
              id: "sort",
              title: gt("Sort", { $context: "noun, sort order menu" }),
              subactions: choices(SORTS, sort, messages, "sort"),
            },
            {
              id: "reset",
              title: gt("Reset filters"),
              attributes: { disabled: !customized },
            },
          ],
          onSelect: (id) => {
            const [field, value] = id.split(":");
            if (field === "state") selectState(value as IssueStateFilter);
            if (field === "status") setPlanningStatus(id.startsWith("status:") ? id.slice(7) : null);
            if (field === "involvement") setInvolvement(value as TaskInvolvement);
            if (field === "sort") setSort(value as IssueSort);
            if (field === "labels" || field === "assignee")
              navigation.navigate("IssueFilterSearch", { kind: field });
            if (field === "reset") {
              selectState("open");
              setInvolvement("all");
              setSort("updated");
              solus.issues.setFilters(NO_ISSUE_FILTERS);
            }
          },
          customized,
        }
      : null;

  const content = (
    <View className={sidebar ? "flex-1 bg-drawer" : "flex-1 bg-screen"}>
      <LegendList
        ref={listRef}
        data={rows}
        extraData={selectedKey}
        keyExtractor={rowKey}
        estimatedItemSize={84}
        drawDistance={1_000}
        onEndReached={() => loadMore()}
        onEndReachedThreshold={0.5}
        refreshControl={
          <RefreshControl
            refreshing={isRefreshing}
            onRefresh={() => void refresh()}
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
            "issues",
            Math.max(0, event.nativeEvent.contentOffset.y + contentTopInset),
          );
        }}
        keyboardDismissMode="on-drag"
        keyboardShouldPersistTaps="handled"
        renderItem={({ item }) => (
          <IssueListRow
            item={item}
            onSelect={selectIssue}
            selected={selectedKey === item.key}
            sidebar={sidebar}
          />
        )}
        ListHeaderComponentStyle={{ zIndex: 1 }}
        ListHeaderComponent={
          <>
            <ScrollView
              horizontal
              showsHorizontalScrollIndicator={false}
              style={{ overflow: "visible" }}
              contentContainerStyle={
                sidebar && Platform.OS === "android"
                  ? { ...FILTER_ROW_STYLE, paddingHorizontal: 20 }
                  : FILTER_ROW_STYLE
              }
            >
              <SavedViewsMenu
                field={issueSavedViewsPreference}
                list="issue"
                suggestedName={involvement === "assigned" ? gt("Issues Assigned to Me") : ""}
                matches={issueViewMatches}
                scope={{
                  query: tab.searchMode === "resting" ? "" : tab.query,
                  state,
                  involvement,
                  sort,
                  labels,
                  assignee,
                }}
                onApply={(view) => {
                  selectState(view.state);
                  setInvolvement(view.involvement);
                  setSort(view.sort);
                  solus.issues.setFilters({ labels: view.labels, assignee: view.assignee });
                  const viewQuery = view.query.trim();
                  workspace.dispatch(
                    viewQuery
                      ? { type: "search", tab: "issues" }
                      : { type: "cancel", tab: "issues", scrollToTop: true },
                  );
                  workspace.dispatch({ type: "query", tab: "issues", query: viewQuery });
                  scrollToTop();
                }}
              />
              <ListFilterMenu
                label={messages(STATES[state])}
                active={state !== "open"}
                accessibilityLabel={gt("Filter by state")}
                actions={choices(STATES, state, messages)}
                onSelect={(id) => {
                  selectState(id as IssueStateFilter);
                  scrollToTop();
                }}
              />
              {planningStatuses.length || planningStatus !== null ? (
                <ListFilterMenu
                  label={planningStatus ?? gt("Planning status")}
                  accessibilityLabel={gt("Filter by planning status")}
                  active={planningStatus !== null}
                  actions={planningStatusActions}
                  onSelect={(id) => {
                    setPlanningStatus(id.startsWith("status:") ? id.slice(7) : null);
                    scrollToTop();
                  }}
                />
              ) : null}
              <ListFilterMenu
                label={messages(INVOLVEMENT[involvement])}
                active={involvement !== "all"}
                accessibilityLabel={gt("Filter by involvement")}
                actions={choices(INVOLVEMENT, involvement, messages)}
                onSelect={(id) => {
                  setInvolvement(id as TaskInvolvement);
                  scrollToTop();
                }}
              />
              <Chip
                label={
                  labels.length === 0
                    ? gt("Labels")
                    : labels.length === 1
                      ? labels[0]!
                      : gt("Labels {count}", { count: labels.length })
                }
                selected={labels.length > 0}
                trailingIcon="chevron.down"
                glass
                colorScheme={themeAppearance}
                accessibilityLabel={gt("Filter by label")}
                onPress={() => navigation.navigate("IssueFilterSearch", { kind: "labels" })}
              />
              <Chip
                label={assignee === null ? gt("Assignee") : (assignee.name ?? assignee.login)}
                selected={assignee !== null}
                trailingIcon="chevron.down"
                glass
                colorScheme={themeAppearance}
                accessibilityLabel={gt("Filter by assignee")}
                onPress={() => navigation.navigate("IssueFilterSearch", { kind: "assignee" })}
              />
              <ListFilterMenu
                label={messages(SORTS[sort])}
                active={sort !== "updated"}
                accessibilityLabel={gt("Sort issues")}
                actions={choices(SORTS, sort, messages)}
                onSelect={(id) => {
                  setSort(id as IssueSort);
                  scrollToTop();
                }}
              />
            </ScrollView>
            <View className="gap-2 px-4 pb-2">
              <View className="self-start">
                <Chip
                  icon="link"
                  label={gt("Open issue URL")}
                  selected={openingUrl}
                  disabled={urlHosts.length === 0}
                  onPress={() => setOpeningUrl(!openingUrl)}
                />
              </View>
              {openingUrl ? (
                <>
                  {urlHosts.length > 1 ? (
                    <View className="flex-row flex-wrap gap-2">
                      {urlHosts.map((host) => (
                        <Chip
                          key={host.id}
                          label={host.label}
                          selected={issueHost?.id === host.id}
                          onPress={() => setIssueHostId(host.id)}
                        />
                      ))}
                    </View>
                  ) : null}
                  <View className="flex-row items-center gap-2">
                    <AppTextInput
                      autoFocus
                      autoCapitalize="none"
                      autoCorrect={false}
                      keyboardType="url"
                      returnKeyType="go"
                      maxLength={2048}
                      accessibilityLabel={gt("Issue URL")}
                      placeholder={gt("Paste a GitHub, Jira or Linear issue URL")}
                      placeholderTextColorClassName="accent-foreground-muted"
                      className="min-w-0 flex-1 rounded-xl px-3 py-2 text-foreground"
                      value={issueUrl}
                      onChangeText={setIssueUrl}
                      onSubmitEditing={openIssueUrl}
                    />
                    <Button label={gt("Open")} disabled={!canOpenUrl} onPress={openIssueUrl} />
                  </View>
                </>
              ) : null}
            </View>
            {notices.map((notice) => (
              <Text key={notice} selectable className="px-4 py-1.5 text-sm text-foreground-muted">
                {notice}
              </Text>
            ))}
          </>
        }
        ListFooterComponent={
          isLoadingMore ? (
            <View className="items-center py-5">
              <AppActivityIndicator
                colorClassName="accent-icon"
                accessibilityLabel={gt("Loading more issues")}
              />
            </View>
          ) : moreFailure ? (
            <View className="items-center gap-2 px-8 py-4">
              <Text className="text-xs text-foreground-muted">
                {errorDisplayMessage(moreFailure, messages) ?? gt("The next page failed.")}
              </Text>
              <Button
                label={gt("Try again")}
                accessibilityLabel={gt("Retry loading more issues")}
                onPress={() => loadMore(true)}
              />
            </View>
          ) : continuable.length > 0 ? (
            <View className="items-center py-4">
              <Button
                label={gt("Load more")}
                accessibilityLabel={gt("Load more issues")}
                onPress={() => loadMore()}
              />
            </View>
          ) : undefined
        }
        ListEmptyComponent={
          isLoading ? (
            <View className="items-center py-12">
              <AppActivityIndicator colorClassName="accent-icon" />
            </View>
          ) : (
            <View className="px-8 py-12">
              <EmptyState
                title={
                  listError
                    ? gt("Couldn't load issues")
                    : connected.length > 0
                      ? query
                        ? gt("No results")
                        : gt("No matching issues")
                      : hosts.length > 0
                        ? gt("Environment offline")
                        : gt("Connect an environment")
                }
                detail={
                  listError ??
                  (connected.length > 0
                    ? gt("Issues from your environments' projects appear here.")
                    : hosts.length > 0
                      ? gt("Reconnect to load issues.")
                      : gt("Add an environment in Settings to browse its issues."))
                }
                variant="plain"
              />
            </View>
          )
        }
      />
    </View>
  );
  return props.renderFrame ? props.renderFrame(headerMenu, content) : content;
}
