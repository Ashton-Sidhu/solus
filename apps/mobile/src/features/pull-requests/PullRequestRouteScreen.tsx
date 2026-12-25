import {
  parsePullRequestAnchor,
  pullRequestAnchorMatchesUrl,
  pullRequestLinkCommit,
} from "@solus-mobile/lib/shared/pullRequestAnchor";
import type { PullRequestDetail } from "@solus-mobile/features/prs/pull-request-directory";
import type { PullRequest } from "@solus/contracts/providers";
import { T, useGT, useMessages, Var } from "gt-react-native";
import { Chip } from "../../components/ui/Chip";
import { pullRequestTabOffset, scrollToPullRequestFiles } from "./pullRequestTabScroll";
import { PullRequestGuideContent } from "./guide/PullRequestGuideScreen";
import { PullRequestArtifactsContent } from "./PullRequestArtifacts";
import { useReviewGuidesEnabled } from "./guide/useReviewGuide";
import { filterPullRequestActivity, type ActivityFilter } from "./pullRequestActivityFilter";
import { PullRequestActivityFilters } from "./PullRequestActivityFilters";
import { usePullRequestActivityFilter } from "./usePullRequestActivityFilter";
import type { LegendListRef } from "@legendapp/list/react-native";
import { AnimatedLegendList } from "@legendapp/list/reanimated";
import Animated from "react-native-reanimated";
import {
  PR_ROW_LAYOUT,
  PR_ROW_ENTER,
  PR_ROW_EXIT,
  PR_POSITION_LAYOUT,
} from "./pullRequestAnimations";
import { openOnProviderLabel, PR_ACTION_ICONS, pullRequestActionLabel } from "./pullRequestActions";
import * as Clipboard from "expo-clipboard";
import { usePullRequestPermissions } from "./usePullRequestPermissions";
import { usePullRequestDescription } from "./usePullRequestDescription";
import { usePullRequestAction, type PullRequestScreen } from "./usePullRequestAction";
import {
  useFocusEffect,
  useNavigation,
  type StaticScreenProps,
} from "@react-navigation/native";
import { copyPullRequestLink, sharePullRequestLink } from "./pullRequestLink";
import { pullRequestStatus } from "./pullRequestStatus";
import {
  useCallback,
  useEffect,
  useEffectEvent,
  useMemo,
  useRef,
  useState,
  type ReactNode,
} from "react";
import { Platform, Pressable, StyleSheet, View } from "react-native";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import { RefreshControl } from "../../components/ui/RefreshControl";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { AppText as Text } from "../../components/ui/AppText";
import { AppBar, type AppBarMenu } from "../../components/ui/AppBar";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { useCopyReferenceTarget } from "../keyboard/copyReferenceTarget";
import { useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import { useAndroidWorkspaceBack } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { SegmentedControl } from "../../components/ui/SegmentedControl";
import { SymbolView } from "../../components/ui/AppSymbol";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { RelativeTime } from "../../components/RelativeTime";
import { usePullRequestConnected } from "./usePullRequestConnected";
import { pullRequestLabelColor } from "./pullRequestList";
import { pullRequestTimelineRows } from "./PullRequestTimeline";
import {
  PullRequestActionToolbar,
  PullRequestCardGroup,
  usePullRequestToolbarHeight,
  usePullRequestVerticalControls,
} from "./PullRequestControls";
import { pullRequestParams, usePullRequestRef, type PullRequestParams } from "./pullRequestRef";
import { usePullRequestDetail, usePullRequestInterest } from "./usePullRequestDetail";
import {
  PullRequestAvatar,
  PullRequestDiffStats,
  PullRequestReadStatus,
} from "./PullRequestPresentation";
import { usePullRequestFilesSection } from "./PullRequestFiles";
import { PullRequestDescription } from "./PullRequestDescription";
import { PullRequestMediaVisibleContext } from "./PullRequestMedia";
import { PullRequestMarkdownRepository } from "./PullRequestMarkdown";
import {
  PullRequestStatusMenu,
  PullRequestChecksRow,
  PullRequestBranchRow,
  PullRequestReviewersRow,
} from "./PullRequestStatusRows";
import { PullRequestApproveAction } from "./PullRequestApproveAction";
import { PullRequestMergeControls } from "./PullRequestMergeControls";
import { PullRequestStackCard } from "./PullRequestStackCard";
import { PullRequestOverviewLoading } from "./PullRequestOverviewLoading";
import { solus } from "../../runtime";

type TabRow = { readonly key: string; readonly content: ReactNode };
type Tab = "overview" | "activity" | "guide" | "artifacts";

const ACTIVITY_PARTS = ["overview", "comments", "threads"] as const;

function usePullRequestActivityRows(
  params: PullRequestParams,
  detail: PullRequestDetail | null,
  filter: ActivityFilter,
) {
  const navigation = useNavigation();
  const messages = useMessages();
  const gt = useGT();
  const { kind, resolved, newestFirst } = filter;
  const filtered = useMemo(
    () => (detail ? filterPullRequestActivity(detail, { kind, resolved, newestFirst }) : null),
    [detail, kind, resolved, newestFirst],
  );
  const reading =
    detail === null || ACTIVITY_PARTS.some((part) => detail.reading?.includes(part) === true);
  const rows = useMemo((): TabRow[] => {
    if (!filtered) return [];
    const built: TabRow[] = pullRequestTimelineRows(
      filtered.activity,
      params,
      navigation,
      newestFirst,
      messages,
    );
    if (built.length || reading) return built;
    return [
      {
        key: "empty",
        content: (
          <Text className="py-6 text-sm text-foreground-muted">
            <T>No activity matches these filters.</T>
          </Text>
        ),
      },
    ];
  }, [filtered, params, navigation, newestFirst, messages, reading]);
  const location = parsePullRequestAnchor(params.navigationUrl);
  const anchor = location?.kind === "timeline" ? location.anchor : null;
  const targetComment =
    anchor && detail
      ? detail.comments.find((comment) => pullRequestAnchorMatchesUrl(anchor, comment.url))
      : undefined;
  const missing = detail?.missing.some((part) => part === "comments" || part === "threads");
  return {
    rows,
    targetKey: targetComment ? `comment:${targetComment.id}` : null,
    hiddenCount: filtered?.hiddenCount ?? 0,
    pending: reading && rows.length === 0,
    error: missing ? gt("Some activity could not be read. Pull to refresh.") : null,
  };
}

function PullRequestIdentity(props: { readonly screen: PullRequestScreen }) {
  const pr = props.screen.detail.overview.pullRequest;
  const gt = useGT();
  return (
    <View className="gap-3">
      <View className="flex-row flex-wrap items-center gap-2">
        <PullRequestStatusMenu screen={props.screen} />
        <PullRequestApproveAction screen={props.screen} />
        {!pr.listSummary ? <PullRequestDiffStats additions={pr.additions} deletions={pr.deletions} compact /> : null}
        {pr.changedFiles !== null ? (
          <Text className="text-2xs text-foreground-muted">
            {gt("{count, plural, one {{count} file} other {{count} files}}", {
              count: pr.changedFiles,
            })}
          </Text>
        ) : (
          <View className="h-3 w-12 rounded bg-subtle-strong" />
        )}
      </View>
      <Text selectable className="text-xl font-t3-bold leading-7">
        {pr.title}
      </Text>
      <View className="flex-row items-center gap-2">
        <PullRequestAvatar
          actor={pr.author ? { login: pr.author, avatarUrl: pr.authorAvatarUrl || null } : null}
          size={20}
        />
        <Text className="min-w-0 flex-1 text-xs font-t3-medium" numberOfLines={1}>
          {pr.author || gt("Unknown author")}
        </Text>
        <Text className="shrink text-right text-2xs text-foreground-muted" numberOfLines={1}>
          <T>
            Updated{" "}
            <Var>
              <RelativeTime timestamp={pr.updatedAt} />
            </Var>{" "}
            ago
          </T>
        </Text>
      </View>
      <View className="flex-row items-start gap-1.5">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Copy base branch {branch}", { branch: pr.baseRef })}
          onPress={() => void Clipboard.setStringAsync(pr.baseRef)}
          className="min-w-0 shrink active:opacity-70"
          hitSlop={8}
        >
          <Text className="font-mono text-2xs text-foreground-muted">{pr.baseRef}</Text>
        </Pressable>
        <View className="pt-0.5">
          <SymbolView name="arrow.left" size={11} tintColorClassName="accent-icon-muted" />
        </View>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Copy head branch {branch}", { branch: pr.headRef })}
          onPress={() => void Clipboard.setStringAsync(pr.headRef)}
          className="min-w-0 shrink active:opacity-70"
          hitSlop={8}
        >
          <Text className="font-mono text-2xs text-foreground-muted">{pr.headRef}</Text>
        </Pressable>
      </View>
    </View>
  );
}

function PullRequestLabels(props: { readonly screen: PullRequestScreen }) {
  const navigation = useNavigation();
  const gt = useGT();
  const { params, permissions } = props.screen;
  const labels = props.screen.detail.overview.pullRequest.labels;
  const editable = permissions.canManageLabels;
  if (!labels.length && !editable) return null;
  return (
    <Animated.View layout={PR_ROW_LAYOUT} className="flex-row flex-wrap gap-2">
      {labels.map((label) => {
        const color = pullRequestLabelColor(label.color);
        return (
          <View
            key={label.name}
            className="max-w-full flex-row items-center gap-1.5 rounded-2xl bg-grouped-card px-3 py-1"
            style={color ? { backgroundColor: `${color}20` } : undefined}
          >
            {color ? (
              <View style={{ width: 6, height: 6, borderRadius: 3, backgroundColor: color }} />
            ) : null}
            <Text textRole="caption" className="shrink text-foreground-muted" numberOfLines={1}>
              {label.name}
            </Text>
          </View>
        );
      })}
      {editable ? (
        <Chip
          label={
            labels.length ? gt("Edit", { $context: "verb, edit labels" }) : gt("Add labels")
          }
          icon="tag"
          size="small"
          accessibilityLabel={gt("Edit labels")}
          onPress={() => navigation.navigate("PullRequestLabels", params)}
        />
      ) : null}
    </Animated.View>
  );
}

function PullRequestOverview(props: {
  readonly screen: PullRequestScreen;
  readonly description: ReturnType<typeof usePullRequestDescription>;
  readonly onDescriptionLayout: (y: number) => void;
  readonly onDescriptionCollapse: () => void;
  readonly descriptionExpanded: boolean;
  readonly onDescriptionExpandedChange: (expanded: boolean) => void;
}) {
  const { screen } = props;
  return (
    <View className="gap-5">
      <PullRequestStackCard params={screen.params} detail={screen.detail} />
      <PullRequestCardGroup>
        <PullRequestChecksRow screen={screen} />
        <PullRequestReviewersRow screen={screen} />
        <Animated.View layout={PR_ROW_LAYOUT}>
          <PullRequestBranchRow screen={screen} />
        </Animated.View>
        <Animated.View layout={PR_ROW_LAYOUT}>
          <PullRequestMergeControls screen={screen} />
        </Animated.View>
      </PullRequestCardGroup>
      <PullRequestLabels screen={screen} />
      <Animated.View
        layout={PR_POSITION_LAYOUT}
        onLayout={(event) => props.onDescriptionLayout(event.nativeEvent.layout.y)}
      >
        {!screen.detail.overview.pullRequest.listSummary ? (
          <PullRequestDescription
            markdown={props.description.body}
            onTaskListChange={props.description.toggleTask}
            collapse={{
              expanded: props.descriptionExpanded,
              onExpandedChange: props.onDescriptionExpandedChange,
              onCollapse: props.onDescriptionCollapse,
            }}
          />
        ) : null}
      </Animated.View>
    </View>
  );
}

const NO_TAB_ROWS: readonly TabRow[] = [];
const GUIDE_ROWS: readonly TabRow[] = [{ key: "guide:body", content: null }];
const ARTIFACTS_ROWS: readonly TabRow[] = [{ key: "artifacts:body", content: null }];

function usePullRequestMenu(
  screen: PullRequestScreen | null,
  pr: PullRequest | null,
  description: ReturnType<typeof usePullRequestDescription>,
): AppBarMenu {
  const navigation = useNavigation();
  const gt = useGT();
  const m = useMessages();
  const params = screen?.params;
  const permissions = screen?.permissions;
  const action = screen?.action;
  const stateAction = action?.available("close")
    ? "close"
    : action?.available("reopen")
      ? "reopen"
      : null;
  return {
    title: gt("Pull request actions"),
    icon: "ellipsis",
    items: [
      ...(params && permissions?.verdicts.length
        ? [
            {
              id: "submit-review",
              title: gt("Submit review"),
              icon: "text.bubble",
              onPress: () =>
                navigation.navigate("PullRequestReview", {
                  ...params,
                  mode: "review",
                  reviewedHeadSha: pr?.headSha,
                }),
            },
          ]
        : []),
      ...(params && permissions?.canComment
        ? [
            {
              id: "add-comment",
              title: gt("Add comment"),
              icon: "plus.bubble",
              onPress: () =>
                navigation.navigate("PullRequestReview", { ...params, mode: "comment" }),
            },
          ]
        : []),
      ...(params && permissions?.canEditPullRequest
        ? [
            {
              id: "edit-title",
              title: gt("Edit title"),
              icon: "pencil",
              onPress: () => navigation.navigate("PullRequestEdit", { ...params, field: "title" }),
            },
            {
              id: "edit-description",
              title: gt("Edit description"),
              icon: "doc.text",
              disabled: description.pending,
              subtitle: description.pending ? gt("Saving…") : undefined,
              onPress: () => navigation.navigate("PullRequestEdit", { ...params, field: "body" }),
            },
          ]
        : []),
      ...(pr
        ? [
            {
              id: "open-on-provider",
              title: openOnProviderLabel(m),
              icon: "arrow.up.right",
              onPress: () => void tryOpenExternalUrl(pr.url, "pull-request"),
            },
            {
              id: "copy-link",
              title: gt("Copy link"),
              icon: "link",
              onPress: () => copyPullRequestLink(pr),
            },
            {
              id: "share",
              title: gt("Share…"),
              icon: "square.and.arrow.up",
              onPress: () => sharePullRequestLink(pr),
            },
          ]
        : []),
      ...(action && stateAction
        ? [
            {
              id: "state",
              title: pullRequestActionLabel(stateAction, m),
              icon: PR_ACTION_ICONS[stateAction],
              destructive: stateAction === "close",
              onPress: () =>
                stateAction === "close" ? action.confirmClose() : void action.perform("reopen"),
            },
          ]
        : []),
    ],
  };
}

export function PullRequestRouteScreen({ route }: StaticScreenProps<PullRequestParams>) {
  const returnToList = useAndroidWorkspaceBack();
  const { layout } = useAdaptiveWorkspaceLayout();
  const navigation = useNavigation();
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const [toolbarHeight, setToolbarHeight] = usePullRequestToolbarHeight(insets.bottom);
  const contentTopInset = useContentTopInset();
  const contentBottomInset = Platform.OS === "ios" ? insets.bottom : 0;
  const params = useMemo(() => pullRequestParams(route.params), [route.params]);
  const target = usePullRequestRef(params);
  usePullRequestInterest(target);
  const detailQuery = usePullRequestDetail(target);
  const detail = detailQuery.data;
  const pr = detail?.overview.pullRequest ?? null;
  useCopyReferenceTarget("pull-request", pr?.url);
  const connected = usePullRequestConnected(params.environmentId);
  const permissions = usePullRequestPermissions(params, detail);
  const action = usePullRequestAction(target, detail, permissions);
  const screen = useMemo(
    (): PullRequestScreen | null =>
      detail ? { params, target, detail, permissions, action } : null,
    [params, target, detail, permissions, action],
  );
  const detailKey = solus.pullRequests.detailKey(target);
  useFocusEffect(
    useCallback(() => {
      void solus.pullRequests.details.load(detailKey);
    }, [detailKey]),
  );
  const [chosenSection, setSection] = useState<Tab>(() => {
    const kind = parsePullRequestAnchor(params.navigationUrl)?.kind;
    return kind === "timeline" || kind === "commits" ? "activity" : "overview";
  });
  const requestedSection = useRef(chosenSection);
  const [listAnimationsReady, setListAnimationsReady] = useState(false);
  const [descriptionExpanded, setDescriptionExpanded] = useState(false);
  const filesContent = usePullRequestFilesSection(params);
  const guidesEnabled = useReviewGuidesEnabled(params);
  const shown = (tab: Tab) => (!guidesEnabled && tab === "guide" ? "overview" : tab);
  const section = shown(chosenSection);
  const activity = usePullRequestActivityFilter(parsePullRequestAnchor(params.navigationUrl)?.kind);
  const activityFilter = activity.filter;
  const activityContent = usePullRequestActivityRows(params, detail, activityFilter);
  const scrollOffsets = useRef<Partial<Record<Tab, number>>>({});
  const currentScrollOffset = useRef<{ tab: Tab; offset: number }>({
    tab: "overview",
    offset: -contentTopInset,
  });
  const bodyY = useRef(0);
  const [headerHeight, setHeaderHeight] = useState(0);
  const [viewportHeight, setViewportHeight] = useState(0);
  const scrollViews = useRef<Partial<Record<Tab, LegendListRef | null>>>({});
  const [listRefs] = useState(() => {
    const listRef = (tab: Tab) => (list: LegendListRef | null) => {
      scrollViews.current[tab] = list;
    };
    return {
      overview: listRef("overview"),
      guide: listRef("guide"),
      activity: listRef("activity"),
      artifacts: listRef("artifacts"),
    };
  });
  const selectSection = (next: Tab) => {
    if (next === section) return;
    const from = shown(requestedSection.current);
    const current =
      currentScrollOffset.current.tab === from
        ? currentScrollOffset.current.offset
        : (scrollOffsets.current[from] ?? -contentTopInset);
    scrollOffsets.current[section] = current;
    const headerEnd = Math.max(-contentTopInset, bodyY.current - contentTopInset);
    const offset = pullRequestTabOffset(current, scrollOffsets.current[next], headerEnd);
    requestedSection.current = next;
    scrollOffsets.current[next] = offset;
    currentScrollOffset.current = { tab: next, offset };
    scrollViews.current[next]?.scrollToOffset({ offset, animated: false });
    setSection(next);
  };
  const followLink = useEffectEvent(() => {
    const linked = parsePullRequestAnchor(params.navigationUrl);
    if (linked?.kind === "diff" || linked?.kind === "code") {
      const commit = pullRequestLinkCommit(params.navigationUrl);
      navigation.navigate("PullRequestFile", {
        ...params,
        path: "",
        ...(commit ? { commit } : {}),
      });
    } else if (linked?.kind === "timeline") {
      selectSection("activity");
      activity.showTimeline();
    } else if (linked?.kind === "commits") {
      selectSection("activity");
      activity.showCommits();
    } else if (linked?.kind === "checks") {
      selectSection("overview");
      scrollViews.current.overview?.scrollToOffset({ offset: -contentTopInset, animated: false });
    } else if (linked?.kind === "summary") {
      selectSection("overview");
    }
  });
  useEffect(() => {
    // oxlint-disable-next-line react/set-state-in-effect -- URL navigation selects the PR section and makes its target visible
    followLink();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- each clicked URL is a fresh navigation request
  }, [params.navigationUrl, params.navigationId]);

  const activityTargetIndex = activityContent.rows.findIndex(
    (row) => row.key === activityContent.targetKey,
  );
  const positionedActivity = useRef<string | null>(null);
  const heldActivityRow = useRef<number | null>(null);
  const positionActivityRow = (index: number) =>
    void scrollViews.current.activity?.scrollToIndex({
      index,
      viewPosition: 0,
      viewOffset: contentTopInset + 12,
      animated: false,
    });
  const revealActivity = useEffectEvent(() => {
    const key = `${params.navigationUrl}:${params.navigationId ?? 0}`;
    if (activityTargetIndex >= 0 && positionedActivity.current !== key) {
      positionedActivity.current = key;
      heldActivityRow.current = activityTargetIndex + 1;
      positionActivityRow(activityTargetIndex + 1);
    }
  });
  useEffect(() => {
    revealActivity();
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- reruns when activity resolves the URL target
  }, [params.navigationUrl, params.navigationId, activityTargetIndex]);
  const filesY = useRef<number | null>(null);
  const descriptionY = useRef(0);
  const pendingDescriptionJump = useRef(false);
  const pendingFilesJump = useRef(false);
  const description = usePullRequestDescription(params, pr, permissions.canEditPullRequest);
  const [refreshing, setRefreshing] = useState(false);
  const refresh = () => {
    if (refreshing) return;
    setRefreshing(true);
    const reads: Promise<void>[] = [solus.pullRequests.details.refresh(detailKey)];
    if (guidesEnabled && pr)
      reads.push(
        solus.pullRequestGuides.guides.refresh(solus.pullRequestGuides.guideKey(target, pr)),
      );
    reads.push(solus.pullRequestArtifacts.refresh(target));
    filesContent.refresh();
    void Promise.all(reads).finally(() => setRefreshing(false));
  };
  const jumpToFiles = () => {
    if (!pendingFilesJump.current || shown(requestedSection.current) !== "overview") return;
    pendingFilesJump.current = !scrollToPullRequestFiles(
      scrollViews.current.overview,
      filesY.current,
      contentTopInset,
    );
  };
  const openFiles = () => {
    pendingFilesJump.current = true;
    if (section !== "overview") selectSection("overview");
    requestAnimationFrame(jumpToFiles);
  };
  const verticalControls = usePullRequestVerticalControls();
  const pullRequestMenu = usePullRequestMenu(screen, pr, description);
  const bodies: Record<Tab, ReactNode> = {
    overview: screen ? (
      <View>
        {screen.detail.reading?.includes("overview") ? (
          <PullRequestOverviewLoading detail={screen.detail} params={params} />
        ) : (
          <PullRequestOverview
            screen={screen}
            description={description}
            descriptionExpanded={descriptionExpanded}
            onDescriptionExpandedChange={setDescriptionExpanded}
            onDescriptionLayout={(y) => {
              descriptionY.current = y;
            }}
            onDescriptionCollapse={() => {
              pendingDescriptionJump.current = true;
            }}
          />
        )}
        <View
          collapsable={false}
          className="mt-8 border-t border-border-subtle pt-3"
          onLayout={(event) => {
            filesY.current = event.nativeEvent.layout.y;
            if (pendingFilesJump.current) requestAnimationFrame(jumpToFiles);
          }}
        >
          {filesContent.header}
        </View>
      </View>
    ) : (
      <View />
    ),
    guide: guidesEnabled ? (
      <View>
        <PullRequestGuideContent params={params} visible={section === "guide"} />
      </View>
    ) : null,
    activity: (
      <View>
        <PullRequestActivityFilters
          value={activityFilter}
          onChange={activity.setFilter}
          hiddenCount={activityContent.hiddenCount}
        />
        <PullRequestReadStatus pending={activityContent.pending} error={activityContent.error} />
      </View>
    ),
    artifacts: (
      <View>
        <PullRequestArtifactsContent
          params={params}
          headSha={pr?.headSha ?? null}
          visible={section === "artifacts"}
        />
      </View>
    ),
  };
  const hasDetail = detail !== null;
  const overviewRows = useMemo(
    (): readonly TabRow[] => [
      { key: "overview:body", content: null },
      ...(hasDetail ? filesContent.rows : NO_TAB_ROWS),
    ],
    [hasDetail, filesContent.rows],
  );
  const activityRows = useMemo(
    (): readonly TabRow[] => [{ key: "activity:body", content: null }, ...activityContent.rows],
    [activityContent.rows],
  );
  const tabRows: Record<Tab, readonly TabRow[]> = {
    overview: overviewRows,
    guide: GUIDE_ROWS,
    activity: activityRows,
    artifacts: ARTIFACTS_ROWS,
  };
  return (
    <PullRequestMarkdownRepository params={params} changeRequest={pr}>
      <View className="flex-1 android:bg-header ios:bg-screen">
        <AppBar
          title={`#${params.number}`}
          subtitle={
            connected
              ? params.repository
              : gt("{repository} · Offline", { repository: params.repository })
          }
          onBack={layout.usesSplitView ? undefined : returnToList}
          menus={verticalControls ? undefined : [pullRequestMenu]}
        />
        <ScreenContent onLayout={(event) => setViewportHeight(event.nativeEvent.layout.height)}>
          {(["overview", "guide", "activity", "artifacts"] as const)
            .filter((tab) => tab !== "guide" || guidesEnabled)
            .map((tab) => (
              <View
                key={tab}
                style={[StyleSheet.absoluteFill, { opacity: section === tab ? 1 : 0 }]}
                pointerEvents={section === tab ? "auto" : "none"}
                accessibilityElementsHidden={section !== tab}
                importantForAccessibility={section === tab ? "auto" : "no-hide-descendants"}
              >
                <AnimatedLegendList
                  ref={listRefs[tab]}
                  onScrollBeginDrag={
                    tab === "activity"
                      ? () => {
                          heldActivityRow.current = null;
                        }
                      : undefined
                  }
                  onScroll={(event) => {
                    const offset = event.nativeEvent.contentOffset.y;
                    scrollOffsets.current[tab] = offset;
                    if (shown(requestedSection.current) === tab)
                      currentScrollOffset.current = { tab, offset };
                  }}
                  className="flex-1"
                  renderScrollComponent={Platform.OS === "ios" ? NativeScrollView : undefined}
                  contentInsetAdjustmentBehavior="never"
                  contentInset={
                    Platform.OS === "ios"
                      ? { top: contentTopInset, bottom: contentBottomInset }
                      : undefined
                  }
                  refreshControl={
                    <RefreshControl refreshing={section === tab && refreshing} onRefresh={refresh} />
                  }
                  alwaysBounceVertical
                  scrollsToTop={section === tab}
                  onItemSizeChanged={({ itemKey }) => {
                    const held = heldActivityRow.current;
                    if (tab === "activity" && held !== null) {
                      if (held !== activityTargetIndex + 1) heldActivityRow.current = null;
                      else positionActivityRow(held);
                      return;
                    }
                    if (
                      tab !== "overview" ||
                      section !== "overview" ||
                      itemKey !== "overview:body" ||
                      !pendingDescriptionJump.current
                    )
                      return;
                    pendingDescriptionJump.current = false;
                    scrollViews.current.overview?.scrollToIndex({
                      index: 0,
                      viewPosition: 0,
                      viewOffset: -descriptionY.current,
                      animated: false,
                    });
                  }}
                  contentContainerStyle={{
                    paddingHorizontal: 16,
                    paddingTop: 8,
                    paddingBottom: 24 + (Platform.OS === "android" ? toolbarHeight : 0),
                    minHeight: Math.max(
                      0,
                      viewportHeight + headerHeight - contentTopInset - contentBottomInset,
                    ),
                  }}
                  data={tabRows[tab]}
                  extraData={bodies[tab]}
                  keyExtractor={(row) => row.key}
                  getItemType={(row) => (row.key === `${tab}:body` ? row.key : tab)}
                  itemLayoutAnimation={tab === "overview" ? undefined : PR_ROW_LAYOUT}
                  onLoad={() => {
                    setListAnimationsReady(true);
                    if (tab === "overview" && pendingFilesJump.current) jumpToFiles();
                  }}
                  renderItem={({ item }) => {
                    const body = item.key === `${tab}:body`;
                    return (
                      <Animated.View
                        key={item.key}
                        entering={listAnimationsReady && !body ? PR_ROW_ENTER : undefined}
                        exiting={listAnimationsReady && !body ? PR_ROW_EXIT : undefined}
                      >
                        <PullRequestMediaVisibleContext value={section === tab}>
                          {body ? bodies[tab] : item.content}
                        </PullRequestMediaVisibleContext>
                      </Animated.View>
                    );
                  }}
                  recycleItems={false}
                  estimatedItemSize={tab === "overview" ? 64 : 220}
                  maintainVisibleContentPosition={false}
                  ListHeaderComponent={
                    <>
                      <PullRequestReadStatus
                        pending={detailQuery.isPending && !screen}
                        error={screen ? null : (detailQuery.error?.message ?? null)}
                      />
                      {screen ? (
                        <View
                          className="gap-5 pb-5"
                          onLayout={(event) => {
                            bodyY.current = event.nativeEvent.layout.height;
                            setHeaderHeight(event.nativeEvent.layout.height);
                          }}
                        >
                          <PullRequestIdentity screen={screen} />
                          {Platform.OS !== "ios" || section === tab ? (
                            <SegmentedControl
                              options={[
                                { value: "overview", label: gt("Overview") },
                                ...(guidesEnabled
                                  ? [
                                      {
                                        value: "guide" as const,
                                        label: gt("Guide", { $context: "review guide tab" }),
                                      },
                                    ]
                                  : []),
                                { value: "activity", label: gt("Activity") },
                                { value: "artifacts", label: gt("Artifacts") },
                              ]}
                              selected={section}
                              onSelect={selectSection}
                              role="tab"
                              size="compact"
                              className="rounded-full border border-border-subtle"
                            />
                          ) : (
                            <View style={{ height: 34 }} />
                          )}
                        </View>
                      ) : null}
                    </>
                  }
                  ListFooterComponent={tab === "overview" ? filesContent.footer : null}
                />
              </View>
            ))}
        </ScreenContent>
        <PullRequestActionToolbar
          pr={detail}
          params={params}
          permissions={permissions}
          menu={pullRequestMenu}
          onOpenFiles={openFiles}
          onHeightChange={setToolbarHeight}
        />
      </View>
    </PullRequestMarkdownRepository>
  );
}
