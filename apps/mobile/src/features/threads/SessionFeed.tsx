import { KeyboardAwareLegendList } from "@legendapp/list/keyboard";
import type { LegendListRef } from "@legendapp/list/react-native";
import { StackActions, useIsFocused, useNavigation } from "@react-navigation/native";
import { useApp, useListened } from "@solus-mobile/app/app-context";
import type { FeedRow, TurnFoldRow } from "@solus-mobile/features/conversation/feed/feed-rows";
import type { ConversationMeta } from "@solus-mobile/features/conversation/conversation-store";
import { isSessionBusyStatus, type SessionOrigin, type SessionStatus } from "@solus/contracts/types";
import { turnKeyOfPrompt } from "@solus-mobile/features/conversation/feed/conversation-feed";
import { useFeedRows, useFeedSummary } from "@solus-mobile/features/conversation/feed/use-feed";
import { artifactHtmlRender } from "@solus-mobile/features/conversation/lib/artifacts";
import type { AgentItem } from "@solus-mobile/features/conversation/lib/agent-cards";
import type { ToolItem } from "@solus-mobile/features/conversation/lib/tool-item";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { CHAT_LIST_ANCHOR_OFFSET, resolveChatListAnchoredEndSpace } from "@solus-mobile/lib/shared/chatList";
import { htmlRenderFrameHeight } from "@solus-mobile/lib/shared/htmlRender";
import type { CodexArtifactTemplate } from "@solus-mobile/lib/shared/codexArtifactTemplates";
import { useGT, useMessages } from "gt-react-native";
import {
  createContext,
  memo,
  use,
  useCallback,
  useEffect,
  useEffectEvent,
  useId,
  useLayoutEffect,
  useMemo,
  useRef,
  useState,
  type ReactNode,
  type RefObject,
} from "react";
import {
  Platform,
  StyleSheet,
  useWindowDimensions,
  View,
  type LayoutChangeEvent,
  type NativeScrollEvent,
  type NativeSyntheticEvent,
} from "react-native";
import Animated, {
  Easing,
  ReduceMotion,
  useAnimatedStyle,
  withTiming,
  type SharedValue,
} from "react-native-reanimated";

import * as Dialog from "../../components/ui/Dialog";
import { FilePreviewModal } from "../../components/ui/FilePreviewModal";
import { PresentationSource } from "../../components/ui/NativePresentation";
import { useAndroidControlSizing } from "../../components/ui/useAndroidControlSizing";
import { useBarInset, useContentTopInset } from "../../components/ui/useBarInset";
import { VideoPreviewModal } from "../../components/ui/VideoPreviewModal";
import { useReduceMotionEnabled } from "../../lib/appState";
import { isDuoDevice } from "../../lib/device-type";
import {
  deriveCenteredContentHorizontalPadding,
  deriveThreadWorkLogSizing,
  type LayoutVariant,
} from "../../lib/layout";
import type { AttachPreviewFile } from "../../lib/mediaActionsSource";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import { uuidv4 } from "../../lib/uuid";
import { useDeviceType } from "../../native/native-layout-metrics";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import type { SelectableMarkdownSkill } from "../../native/SelectableMarkdownText";
import { FrameReportScopeContext } from "./frame-height-report";
import { canForkSessionResponse, forkSessionResponse } from "./response-fork";
import { useOpeningHistoryFill } from "./use-opening-history-fill";
import { fileRoutePathSegments } from "../files/filePath";
import { useWorkspaceSettledContentWidth } from "../layout/workspace-content-width";
import { useSelectWorkspaceDetail } from "../layout/workspace/useSelectWorkspaceDetail";
import { useReviewCommentColors } from "../review/ReviewCommentCard";
import { openSettings } from "../settings/settings-navigation";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { htmlRenderRowHeight, ThreadHtmlPreviewsReady } from "./HtmlRenderWebView";
import { FeedRowScopeProvider, type FeedRowScope } from "./rows/feed-row-scope";
import { FeedRowView } from "./rows/FeedRowView";
import {
  DISCLOSURE_DETAIL_DELAY_MS,
  DISCLOSURE_DETAIL_FADE_MS,
  DisclosureRow,
  feedContentEnd,
  FeedGapControl,
  FeedLoadEarlierControl,
  FeedMediaVisibility,
  FeedPlaceholder,
  FeedScrollView,
  type DisclosureLayout,
  type FeedHistoryControls,
} from "./rows/feed-list-parts";
import { useMarkdownStyles } from "./rows/markdown-styles";
import type { MessageForkPoint, MessageRowEnvironment } from "./rows/message-environment";
import { useMessageMedia } from "./rows/use-message-link-handlers";
import type { WorkRowEnvironment } from "./rows/work-environment";
import { useOptionalConversationMeta } from "./rows/work-meta";
import { fixedWorkRowHeight } from "./rows/work-sizing";
import { SessionOriginDivider, ThreadStatusLine, type ThreadStatusLineModel } from "./thread-context-divider";
import { useOpenThreadInspector } from "./thread-inspector-navigation";
import { watchShownPage } from "./threadForkNavigation";
import type { ThreadContentPresentation } from "./threadContentPresentation";
import {
  THREAD_FEED_MAINTAIN_SCROLL_AT_END,
  THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD,
} from "./threadFeedEndFollow";
import { AwayHostCard } from "./AwayHostCard";
import { useMessageTimeFormatter } from "./useMessageTimeFormatter";
import { useOpenLinkedThread, useOpenLinkedThreadRead } from "./useOpenLinkedThread";
import {
  WorktreeSetupCard,
  WorktreeSetupDetails,
  WorktreeSetupFoldChip,
  worktreeSetupHandedOff,
  type WorktreeSetupCardProps,
} from "./worktree-setup-card";

export interface SessionFeedProps {
  readonly scope: FeedRowScope;
  readonly worktreeSetup?: WorktreeSetupCardProps | null;
  readonly onEditQueuedPrompt: ((queueId: string) => void) | null;
  readonly workspaceRoot: string | null;
  readonly suppressEmptyPlaceholder?: boolean;
  readonly statusLines?: ReadonlyArray<ThreadStatusLineModel>;
  readonly contentPresentation: ThreadContentPresentation;
  readonly listRef: RefObject<LegendListRef | null>;
  readonly freeze: SharedValue<boolean>;
  readonly anchorMessageId: string | null;
  readonly jumpToMessageId?: string | null;
  readonly onJumpedToMessage?: () => void;
  readonly contentInsetEndAdjustment: SharedValue<number>;
  readonly composerInsetReady?: boolean;
  readonly pauseEndFollow?: boolean;
  readonly onOpeningLanded?: () => void;
  readonly keyboardOffset: number;
  readonly fitShortFeedToViewport?: boolean;
  readonly contentBottomInset?: number;
  readonly historyControls?: FeedHistoryControls;
  readonly contentMaxWidth?: number;
  readonly contentSideInsets?: { readonly left: number; readonly right: number };
  readonly layoutVariant?: LayoutVariant;
  readonly usesAutomaticContentInsets?: boolean;
  readonly onHeaderMaterialVisibilityChange?: (visible: boolean) => void;
  readonly onIsAtEndChange?: (isAtEnd: boolean) => void;
  readonly skills?: ReadonlyArray<SelectableMarkdownSkill>;
  readonly onUseArtifactTemplate?: (template: CodexArtifactTemplate) => void;
  readonly onAttachPreviewFile?: AttachPreviewFile | undefined;
}

interface RowShell {
  readonly messageEnv: MessageRowEnvironment;
  readonly workEnv: WorkRowEnvironment;
  readonly setRetainedRowKey: (update: (current: string | null) => string | null) => void;
}

interface RowSlots {
  readonly setupRowKey: string | null;
  readonly setup: ReactNode;
  readonly gapRowKey: string | null;
  readonly gap: ReactNode;
}

const RowShellContext = createContext<RowShell | null>(null);
const DisclosureContext = createContext<DisclosureLayout | null>(null);
const RowSlotsContext = createContext<RowSlots>({ setupRowKey: null, setup: null, gapRowKey: null, gap: null });

const FEED_PADDING_TOP = 12;
const ASSISTANT_ROW_HORIZONTAL_PADDING = 3.5;
const MEDIA_VIEWABILITY_CONFIG = { itemVisiblePercentThreshold: 0 };
const selectSessionStatus = (meta: ConversationMeta): SessionStatus | null => meta.status;
const selectShownOrigin = (meta: ConversationMeta): SessionOrigin | null =>
  meta.history.hasMoreHistory || meta.historyGapOrdinal !== null ? null : meta.startedBy;

function GapSlot(props: { readonly rowKey: string }) {
  const slots = use(RowSlotsContext);
  return slots.gapRowKey === props.rowKey ? slots.gap : null;
}

function SetupSlot(props: { readonly rowKey: string }) {
  const slots = use(RowSlotsContext);
  return slots.setupRowKey === props.rowKey ? slots.setup : null;
}

function FeedListDisclosure(props: { readonly row: FeedRow; readonly index: number; readonly children: ReactNode }) {
  const layout = use(DisclosureContext);
  return (
    <DisclosureRow itemKey={props.row.key} index={props.index} layout={layout}>
      {props.children}
    </DisclosureRow>
  );
}

const FeedListItem = memo(function FeedListItem(props: { readonly row: FeedRow; readonly index: number }) {
  const shell = use(RowShellContext);
  if (!shell) return null;
  const { row } = props;
  return (
    <FeedListDisclosure row={row} index={props.index}>
      <FeedMediaVisibility rowKey={row.key} setRetainedRowKey={shell.setRetainedRowKey}>
        <GapSlot rowKey={row.key} />
        <FeedRowView row={row} messageEnv={shell.messageEnv} workEnv={shell.workEnv} />
        <SetupSlot rowKey={row.key} />
      </FeedMediaVisibility>
    </FeedListDisclosure>
  );
});

const renderFeedItem = (info: { readonly item: FeedRow; readonly index: number }) => (
  <FeedListItem row={info.item} index={info.index} />
);
const feedRowKey = (row: FeedRow) => row.key;
const feedRowType = (row: FeedRow) =>
  row.kind === "assistant" ? (row.isTerminal ? "assistant" : "assistant:progress") : row.kind;
const anchorIdOf = (row: FeedRow) =>
  row.kind === "user" ? row.itemId : row.kind === "queued-prompt" ? row.key : null;

let lastCompactViewport: { windowWidth: number; windowHeight: number; height: number } | null = null;
let lastSplitViewport: { windowWidth: number; width: number; height: number } | null = null;

function gapRowKeyOf(
  rows: readonly FeedRow[],
  scope: FeedRowScope,
  gapOrdinal: number | null | undefined,
): string | null | undefined {
  if (gapOrdinal === null || gapOrdinal === undefined || !scope.store) return undefined;
  const order = scope.store.orderSnapshot();
  for (let index = gapOrdinal; index < order.length; index += 1) {
    const id = order[index]!;
    const rowIndex = scope.feed.rowIndexOf(id);
    if (rowIndex >= 0) return rows[rowIndex]?.key ?? null;
    const turnKey = scope.feed.turnKeyOf(id);
    const fold = turnKey === null ? undefined : rows.find((row) => row.kind === "turn-fold" && row.turnKey === turnKey);
    if (fold) return fold.key;
  }
  return null;
}

export const SessionFeed = memo(function SessionFeed(props: SessionFeedProps) {
  const { scope, listRef, onIsAtEndChange, onHeaderMaterialVisibilityChange } = props;
  const { feed } = scope;
  const rows = useFeedRows(feed);
  const summary = useFeedSummary(feed);
  const sessionStatus = useOptionalConversationMeta(scope.store, selectSessionStatus, null);
  const origin = useOptionalConversationMeta(scope.store, selectShownOrigin, null);
  const latestTurnKey = summary.latestPromptId === null ? null : turnKeyOfPrompt(summary.latestPromptId);
  const latestTurnRef = useRef({ feed, latestTurnKey, sessionStatus });
  useLayoutEffect(() => {
    const previous = latestTurnRef.current;
    latestTurnRef.current = { feed, latestTurnKey, sessionStatus };
    if (previous.feed !== feed) return;
    if (previous.latestTurnKey !== latestTurnKey) {
      if (previous.latestTurnKey !== null) feed.expansion.setOpen(previous.latestTurnKey, false);
    } else if (
      sessionStatus === "interrupted" &&
      previous.sessionStatus !== null &&
      isSessionBusyStatus(previous.sessionStatus) &&
      latestTurnKey !== null
    ) {
      feed.expansion.setOpen(latestTurnKey, true);
    }
  }, [feed, latestTurnKey, sessionStatus]);
  const app = useApp();
  const [startedAsDraft] = useState(() => props.suppressEmptyPlaceholder === true);
  const gt = useGT();
  const m = useMessages();
  const formatMessageTime = useMessageTimeFormatter();
  const navigation = useNavigation();
  const selectDetail = useSelectWorkspaceDetail();
  const openInspector = useOpenThreadInspector();
  const openLinkedThread = useOpenLinkedThread();
  const openLinkedRead = useOpenLinkedThreadRead();
  const deviceType = useDeviceType();
  const duoColumns = useNativeWorkspaceColumnsSupported() && isDuoDevice(deviceType);
  const hostId = scope.hostId;
  const sessionId = scope.sessionId;
  const frameReportScope = useMemo(
    () => ({ environmentId: hostId, sessionId: sessionId }),
    [hostId, sessionId],
  );
  const [retainedMediaRowKey, setRetainedMediaRowKey] = useState<string | null>(null);
  const focused = useIsFocused();
  if (!focused && retainedMediaRowKey !== null) setRetainedMediaRowKey(null);
  const { themeAppearance, appearance } = useAppearancePreferences();
  const headerMaterialVisibleRef = useRef(false);
  const { width: windowWidth, height: windowHeight, fontScale } = useWindowDimensions();
  const workRowSizing = useMemo(
    () => deriveThreadWorkLogSizing({ baseFontSize: appearance.baseFontSize, fontScale }),
    [appearance.baseFontSize, fontScale],
  );
  const settledPaneWidth = useWorkspaceSettledContentWidth();
  const splitLayout = (props.layoutVariant ?? "compact") !== "compact";
  const [initialSplitViewport] = useState(() =>
    splitLayout && lastSplitViewport?.windowWidth === windowWidth ? lastSplitViewport : null,
  );
  const [measuredViewportWidth, setViewportWidth] = useState(() =>
    splitLayout ? (initialSplitViewport?.width ?? 0) : windowWidth,
  );
  const viewportWidth =
    settledPaneWidth !== null ? Math.round(settledPaneWidth) : measuredViewportWidth;
  const [viewportHeight, setViewportHeight] = useState(() =>
    !splitLayout && lastCompactViewport?.windowWidth === windowWidth &&
      lastCompactViewport.windowHeight === windowHeight
      ? lastCompactViewport.height : initialSplitViewport?.height ?? (splitLayout ? 0 : windowHeight),
  );
  const [disclosureLayout, setDisclosureLayout] = useState<DisclosureLayout | null>(null);
  const disclosureMotionRef = useRef<DisclosureLayout | null>(null);
  const disclosureMotionTimer = useRef<ReturnType<typeof setTimeout> | null>(null);
  const disclosureSettleFrameRef = useRef<number | null>(null);
  const disclosureSettleSecondFrameRef = useRef<number | null>(null);
  const reduceMotion = useReduceMotionEnabled();
  const presentationSourceId = useId();
  const horizontalPadding = splitLayout ? 20 : 16;
  const contentLeftInset = props.contentSideInsets?.left ?? 0;
  const contentRightInset = props.contentSideInsets?.right ?? 0;
  const usableViewportWidth = Math.max(0, viewportWidth - contentLeftInset - contentRightInset);
  const contentHorizontalPadding = deriveCenteredContentHorizontalPadding({
    viewportWidth: usableViewportWidth,
    maxContentWidth: props.contentMaxWidth ?? null,
    minimumPadding: horizontalPadding,
  });
  const contentWidth = Math.max(0, usableViewportWidth - contentHorizontalPadding * 2);
  const userBubbleMaxWidth = contentWidth * 0.85;
  const markdownContentWidth = Math.max(0, contentWidth - ASSISTANT_ROW_HORIZONTAL_PADDING * 2);
  const reviewCommentBubbleWidth = Math.min(Math.max(280, contentWidth * 0.85), contentWidth);
  const barInset = useBarInset();
  const columnTopInset = useContentTopInset();
  const bottomContentInset = props.contentBottomInset ?? 18;
  const usesNativeAutomaticInsets =
    props.usesAutomaticContentInsets === true && Platform.OS === "ios";
  const topContentInset = usesNativeAutomaticInsets ? 0 : columnTopInset;
  const anchorTopInset = usesNativeAutomaticInsets ? barInset : topContentInset;
  const theme = useUniwindTheme();
  const iconSubtleColor = theme["--color-icon-subtle"];
  const screenColor = theme["--color-screen"];
  const userBubbleColor = theme["--color-user-bubble"];
  const { buttonSize: androidButtonSize, smallIconSize: androidIconSize } = useAndroidControlSizing();
  const replyActionSize = useMemo(
    () =>
      Platform.OS === "android"
        ? { button: androidButtonSize, icon: androidIconSize }
        : { button: 28, icon: 13 },
    [androidButtonSize, androidIconSize],
  );
  const markdownStyles = useMarkdownStyles();
  const reviewCommentColors = useReviewCommentColors();
  const media = useMessageMedia({
    hostId,
    sessionId,
    workspaceRoot: props.workspaceRoot,
    skills: props.skills,
    markdownStyles,
    presentationSourceId,
  });
  const [setupDetailsSessionId, setSetupDetailsSessionId] = useState<string | null>(null);
  const setupDetailsOpen = setupDetailsSessionId === sessionId && !!props.worktreeSetup;
  const openSetupDetails = useCallback(() => setSetupDetailsSessionId(sessionId), [sessionId]);

  const preserveDisclosurePosition = (anchorKey: string | null) => {
    const list = listRef.current;
    const working = feed.summary().isWorking;
    if (anchorKey !== null && list && !(working && list.getState().isFollowingEnd)) {
      list.cancelScroll();
      list.anchorVisibleContent({ key: anchorKey });
    }
    if (list && anchorKey && !reduceMotion) {
      const state = list.getState();
      const anchorIndex = state.indexByKey(anchorKey);
      if (anchorIndex !== undefined) {
        const anchor = state.positionAtIndex(anchorIndex);
        const anchorTop = state.elementAtIndex(anchorIndex)?.getBoundingClientRect().top;
        const positions = new Map<string, number>();
        const shown = feed.rows();
        for (let i = state.startBuffered; i <= state.endBuffered; i++) {
          const row = shown[i];
          if (!row) continue;
          const displayed =
            disclosureMotionRef.current &&
            state.elementAtIndex(i)?.firstElementChild?.getBoundingClientRect().top;
          positions.set(
            row.key,
            displayed != null && anchorTop !== undefined
              ? displayed - anchorTop
              : state.positionAtIndex(i) - anchor,
          );
        }
        const motion = {
          positions,
          anchorIndex,
          anchorToEnd: (feedContentEnd(state) ?? anchor) - anchor,
          list,
          playing: false,
        };
        if (disclosureMotionTimer.current !== null) clearTimeout(disclosureMotionTimer.current);
        disclosureMotionRef.current = motion;
        setDisclosureLayout(motion);
        settleDisclosureAfterLayout();
      }
    }
  };
  const preserveRef = useRef(preserveDisclosurePosition);
  preserveRef.current = preserveDisclosurePosition;
  const onWillToggleRow = useCallback((anchorRowKey: string) => preserveRef.current(anchorRowKey), []);

  const onForkReply = useCallback(
    async (point: MessageForkPoint) => {
      const targetSessionId = uuidv4();
      const stillOnSourcePage = watchShownPage();
      try {
        await forkSessionResponse({
          hostId,
          sessionId,
          sourceSessionId: point.sourceSessionId,
          targetSessionId,
          pointId: point.forkPointId,
        });
      } catch (error) {
        if (!stillOnSourcePage()) return;
        Dialog.alert(
          gt("Could not confirm fork"),
          errorDisplayMessage(error, m) ?? gt("Reconnect and check the thread list before trying again."),
        );
        return;
      }
      if (!stillOnSourcePage()) return;
      selectDetail({
        name: "Thread",
        params: { environmentId: hostId, threadId: targetSessionId },
      });
    },
    [hostId, sessionId, gt, m, selectDetail],
  );
  useListened(app.connections.changes, () => canForkSessionResponse(hostId, sessionId));
  const canFork = useListened(app.threads.changes, () => canForkSessionResponse(hostId, sessionId));

  const agentHostName = useCallback(
    (agent: AgentItem) => {
      const childHost = app.cloudSessions.headFor(agent.sessionId);
      const host = childHost?.lastRunServerId ?? childHost?.lastRunHostId ?? agent.serverId;
      return host && host !== hostId ? (app.connections.nameOf(host) ?? host) : null;
    },
    [app, hostId],
  );
  const openAgentSessionRef = useRef<(agent: AgentItem) => void>(() => {});
  openAgentSessionRef.current = (agent: AgentItem) => {
    const head = app.cloudSessions.headFor(agent.sessionId);
    const childHost = head?.lastRunServerId ?? head?.lastRunHostId ?? agent.serverId ?? hostId;
    const source = { environmentId: hostId, threadId: sessionId };
    if (childHost !== hostId && app.connections.readiness(childHost).readiness !== "ready") {
      openLinkedRead(
        { environmentId: childHost, threadId: agent.sessionId },
        {
          viaEnvironmentId: hostId,
          label: app.connections.nameOf(childHost) ?? childHost,
        },
        agent.title,
        { source },
      );
      return;
    }
    const target = { environmentId: childHost, threadId: agent.sessionId };
    if (openInspector(source, { type: "thread", ...target })) return;
    navigation.dispatch(StackActions.push("Thread", target));
  };
  const onOpenAgentSession = useCallback((agent: AgentItem) => openAgentSessionRef.current(agent), []);
  const onOpenAgentTranscript = useCallback(
    (tool: ToolItem, title: string) =>
      navigation.navigate("ProviderAgentTranscript", {
        environmentId: hostId,
        threadId: sessionId,
        toolId: tool.toolId,
        title,
      }),
    [navigation, hostId, sessionId],
  );
  const onOpenFile = useCallback(
    (file: { readonly hostPath: string }) =>
      navigation.navigate("ThreadFile", {
        environmentId: hostId,
        threadId: sessionId,
        path: fileRoutePathSegments(file.hostPath),
      }),
    [navigation, hostId, sessionId],
  );
  const onOpenSession = useCallback(
    (targetSessionId: string) => openLinkedThread({ environmentId: hostId, threadId: targetSessionId }),
    [openLinkedThread, hostId],
  );
  const onOpenAutomation = useCallback(
    () => openSettings(navigation, "SettingsScheduledTasks"),
    [navigation],
  );

  const setupChipShown =
    !!props.worktreeSetup &&
    worktreeSetupHandedOff(props.worktreeSetup) &&
    props.worktreeSetup.snapshot.phase === "running";
  const worktreeSetup = props.worktreeSetup;
  const renderTurnFoldAccessory = useMemo(
    () =>
      setupChipShown && worktreeSetup
        ? (row: TurnFoldRow) =>
            row.isLive ? (
              <WorktreeSetupFoldChip
                {...worktreeSetup}
                detailsOpen={setupDetailsOpen}
                onOpenDetails={openSetupDetails}
              />
            ) : null
        : undefined,
    [setupChipShown, worktreeSetup, setupDetailsOpen, openSetupDetails],
  );

  const messageEnv = useMemo<MessageRowEnvironment>(
    () => ({
      iconSubtleColor,
      userBubbleColor,
      markdownStyles,
      reviewCommentColors,
      replyActionSize,
      contentWidth,
      markdownContentWidth,
      userBubbleMaxWidth,
      reviewCommentBubbleWidth,
      isDuoColumns: duoColumns,
      skills: props.skills,
      linkHandlers: media.linkHandlers,
      renderImage: media.renderImage,
      formatMessageTime,
      onPressPreview: media.onPressPreview,
      onPlaybackStart: media.onPlaybackStart,
      onOpenFile,
      onOpenSession,
      onOpenAutomation,
      onForkReply: canFork ? onForkReply : null,
      onEditQueuedPrompt: props.onEditQueuedPrompt,
      onUseArtifactTemplate: props.onUseArtifactTemplate ?? null,
    }),
    [
      iconSubtleColor,
      userBubbleColor,
      markdownStyles,
      reviewCommentColors,
      replyActionSize,
      contentWidth,
      markdownContentWidth,
      userBubbleMaxWidth,
      reviewCommentBubbleWidth,
      duoColumns,
      props.skills,
      media.linkHandlers,
      media.renderImage,
      formatMessageTime,
      media.onPressPreview,
      media.onPlaybackStart,
      onOpenFile,
      onOpenSession,
      onOpenAutomation,
      canFork,
      onForkReply,
      props.onEditQueuedPrompt,
      props.onUseArtifactTemplate,
    ],
  );
  const workEnv = useMemo<WorkRowEnvironment>(
    () => ({
      iconSubtleColor,
      screenColor,
      themeAppearance,
      rowSizing: workRowSizing,
      contentWidth,
      markdownContentWidth,
      renderViewedImage: media.renderViewedImage,
      onWillToggleRow,
      onOpenAgentSession,
      onOpenAgentTranscript,
      agentHostName,
      ...(renderTurnFoldAccessory ? { renderTurnFoldAccessory } : {}),
    }),
    [
      iconSubtleColor,
      screenColor,
      themeAppearance,
      workRowSizing,
      contentWidth,
      markdownContentWidth,
      media.renderViewedImage,
      onWillToggleRow,
      onOpenAgentSession,
      onOpenAgentTranscript,
      agentHostName,
      renderTurnFoldAccessory,
    ],
  );
  const rowShell = useMemo<RowShell>(
    () => ({ messageEnv, workEnv, setRetainedRowKey: setRetainedMediaRowKey }),
    [messageEnv, workEnv],
  );

  const reportHeaderMaterialVisibility = (visible: boolean) => {
    if (headerMaterialVisibleRef.current === visible) return;
    headerMaterialVisibleRef.current = visible;
    onHeaderMaterialVisibilityChange?.(visible);
  };
  const feedSessionKey = JSON.stringify([hostId, sessionId]);
  const [loadedListKey, setLoadedListKey] = useState<string | null>(null);
  const [landedListKey, setLandedListKey] = useState<string | null>(null);
  const composerInsetReady = props.composerInsetReady !== false;
  const settling =
    !startedAsDraft &&
    props.anchorMessageId === null &&
    rows.length > 0 &&
    landedListKey !== feedSessionKey;
  const canScrollBack = useCallback(() => {
    const state = listRef.current?.getState();
    return !!state && state.scrollLength > 0 && state.contentLength > state.scrollLength + 2;
  }, [listRef]);
  const openingGestures = useOpeningHistoryFill(
    landedListKey === feedSessionKey && !props.jumpToMessageId ? props.historyControls?.fillOpeningHistory : undefined,
    props.historyControls?.historyCursor,
    props.historyControls?.hasOpeningPage === true,
    feedSessionKey,
    canScrollBack,
  );
  const landingFallback = useRef<ReturnType<typeof setTimeout> | null>(null);
  const finishOpening = useEffectEvent(() => {
    if (landingFallback.current !== null) {
      clearTimeout(landingFallback.current);
      landingFallback.current = null;
    }
    setLandedListKey(feedSessionKey);
    props.onOpeningLanded?.();
  });
  const reportMetrics = (ready: boolean) => {
    const state = listRef.current?.getState();
    if (!state) return;
    if (
      ready &&
      landedListKey !== feedSessionKey &&
      composerInsetReady &&
      (!settling || state.distanceFromEnd <= 2 || !state.isFollowingEnd || props.jumpToMessageId)
    ) {
      finishOpening();
    }
    onIsAtEndChange?.(settling || state.isAtEnd || state.isFollowingEnd);
  };
  useLayoutEffect(() => {
    if (settling && loadedListKey === feedSessionKey && composerInsetReady) {
      const list = listRef.current;
      const state = list?.getState();
      if (state && state.distanceFromEnd > 2 && !props.jumpToMessageId) {
        void list?.scrollToEnd({ animated: false });
      }
      reportMetrics(true);
    }
  }, [settling, loadedListKey, feedSessionKey, composerInsetReady, listRef, props.jumpToMessageId]);
  const feedRevealStyle = useAnimatedStyle(
    () => ({
      opacity: settling
        ? 0
        : withTiming(1, {
            duration: reduceMotion ? 0 : 45,
            easing: Easing.out(Easing.quad),
            reduceMotion: ReduceMotion.System,
          }),
    }),
    [settling, reduceMotion],
  );
  const handleMetricsChange = () => reportMetrics(loadedListKey === feedSessionKey);
  const handleScroll = (event: NativeSyntheticEvent<NativeScrollEvent>) => {
    reportHeaderMaterialVisibility(
      event.nativeEvent.contentOffset.y + (usesNativeAutomaticInsets ? barInset : 0) > 6,
    );
    handleMetricsChange();
  };
  useLayoutEffect(() => {
    const state = listRef.current?.getState();
    if (!state) return;
    handleMetricsChange();
    const stops = [
      state.listen("isAtEnd", handleMetricsChange),
      state.listen("isFollowingEnd", handleMetricsChange),
      state.listen("totalSize", handleMetricsChange),
      state.listen("footerSize", handleMetricsChange),
      state.listen("headerSize", handleMetricsChange),
    ];
    return () => {
      for (const stop of stops) stop();
    };
  }, [listRef, handleMetricsChange]);

  const requestedJumpId = props.jumpToMessageId ?? null;
  const jumpTurnKey = requestedJumpId === null ? null : feed.turnKeyOf(requestedJumpId);
  const jumpToMessageId = jumpTurnKey === null ? null : requestedJumpId;
  const jumpReady = jumpToMessageId !== null && loadedListKey === feedSessionKey;
  const jumpIndex = jumpReady ? feed.rowIndexOf(jumpToMessageId) : null;
  const abandonJump = useEffectEvent(() => props.onJumpedToMessage?.());
  useLayoutEffect(() => {
    if (jumpIndex !== -1 || jumpTurnKey === null || jumpToMessageId === null) return;
    feed.expansion.setOpen(jumpTurnKey, true);
    if (feed.rowIndexOf(jumpToMessageId) < 0) abandonJump();
  }, [jumpIndex, jumpTurnKey, jumpToMessageId, feed]);
  const landJump = useEffectEvent((index: number) => {
    const list = listRef.current;
    if (!list) return;
    let cancelled = false;
    const positioning = list.scrollToIndex({ index, viewPosition: 0.2, animated: false });
    void Promise.resolve(positioning).then(() => {
      if (!cancelled && listRef.current === list) props.onJumpedToMessage?.();
    });
    return () => {
      cancelled = true;
    };
  });
  useEffect(() => {
    if (jumpIndex !== null && jumpIndex >= 0) return landJump(jumpIndex);
    // oxlint-disable-next-line react/exhaustive-effect-dependencies -- Jumping to a different message whose row index is unchanged must still land the jump.
  }, [jumpToMessageId, jumpIndex]);

  const handleViewportLayout = (event: LayoutChangeEvent) => {
    const nextWidth = Math.round(event.nativeEvent.layout.width);
    const nextHeight = Math.round(event.nativeEvent.layout.height);
    if (splitLayout) lastSplitViewport = { windowWidth, width: nextWidth, height: nextHeight };
    else if (nextHeight > 0 && nextWidth === Math.round(windowWidth)) {
      lastCompactViewport = { windowWidth, windowHeight, height: nextHeight };
    }
    setViewportWidth((current) => (Math.abs(current - nextWidth) > 1 ? nextWidth : current));
    setViewportHeight((current) => (Math.abs(current - nextHeight) > 1 ? nextHeight : current));
  };

  const anchoredEndSpace = resolveChatListAnchoredEndSpace(rows, props.anchorMessageId, anchorIdOf, {
    anchorOffset: anchorTopInset + CHAT_LIST_ANCHOR_OFFSET,
  });

  useEffect(
    () => () => {
      if (landingFallback.current !== null) clearTimeout(landingFallback.current);
      if (disclosureMotionTimer.current !== null) clearTimeout(disclosureMotionTimer.current);
      if (disclosureSettleFrameRef.current !== null) cancelAnimationFrame(disclosureSettleFrameRef.current);
      if (disclosureSettleSecondFrameRef.current !== null) {
        cancelAnimationFrame(disclosureSettleSecondFrameRef.current);
      }
    },
    [],
  );

  function settleDisclosureAfterLayout() {
    if (disclosureSettleFrameRef.current !== null) cancelAnimationFrame(disclosureSettleFrameRef.current);
    if (disclosureSettleSecondFrameRef.current !== null) {
      cancelAnimationFrame(disclosureSettleSecondFrameRef.current);
    }
    disclosureSettleFrameRef.current = requestAnimationFrame(() => {
      disclosureSettleSecondFrameRef.current = requestAnimationFrame(() => {
        const motion = disclosureMotionRef.current;
        if (motion && !motion.playing) {
          const playing = { ...motion, playing: true };
          disclosureMotionRef.current = playing;
          setDisclosureLayout(playing);
          disclosureMotionTimer.current = setTimeout(
            () => {
              disclosureMotionRef.current = null;
              setDisclosureLayout(null);
              disclosureMotionTimer.current = null;
            },
            DISCLOSURE_DETAIL_DELAY_MS + DISCLOSURE_DETAIL_FADE_MS + 16,
          );
        }
        disclosureSettleFrameRef.current = null;
        disclosureSettleSecondFrameRef.current = null;
      });
    });
  }

  const handleItemSizeChanged = () => {
    if (disclosureMotionRef.current && !disclosureMotionRef.current.playing) {
      settleDisclosureAfterLayout();
    }
  };

  const [detailRevision, setDetailRevision] = useState(0);
  useEffect(
    () =>
      feed.expansion.subscribe((key) => {
        if (key.startsWith("tool-detail:")) {
          setDetailRevision((revision) => revision + 1);
          return;
        }
        if (!key.startsWith("user-message:")) return;
        const shown = feed.rows();
        const index = feed.rowIndexOf(key.slice("user-message:".length));
        const row = shown[index];
        if (!row) return;
        const list = listRef.current;
        if (!feed.expansion.isOpen(key) && list) {
          const anchor = list.anchorVisibleContent({ key: row.key, hold: false });
          const next = shown[index + 1];
          if (anchor && anchor.offset > 0 && next) {
            preserveRef.current(next.key);
            return;
          }
        }
        preserveRef.current(row.key);
      }),
    [feed, listRef],
  );

  const gapRowKey = gapRowKeyOf(rows, scope, props.historyControls?.gapOrdinal);
  const onLoadGap = props.historyControls?.onLoadGap;
  const setupRowIndex = rows.findIndex((row) => row.kind === "user");
  const setupNode = useMemo(
    () =>
      worktreeSetup ? (
        <WorktreeSetupCard
          key={sessionId}
          {...worktreeSetup}
          detailsOpen={setupDetailsOpen}
          onOpenDetails={openSetupDetails}
        />
      ) : null,
    [worktreeSetup, sessionId, setupDetailsOpen, openSetupDetails],
  );
  const hasGap = !!onLoadGap && gapRowKey !== undefined;
  const gapNode = useMemo(
    () => (hasGap && onLoadGap ? <FeedGapControl onLoad={onLoadGap} /> : null),
    [hasGap, onLoadGap],
  );
  const setupRowKey = setupRowIndex >= 0 ? rows[setupRowIndex]!.key : null;
  const rowSlots = useMemo<RowSlots>(
    () => ({ setupRowKey, setup: setupNode, gapRowKey: gapRowKey ?? null, gap: gapNode }),
    [setupRowKey, setupNode, gapRowKey, gapNode],
  );

  const { contentInsetEndAdjustment } = props;
  const attachList = (list: LegendListRef | null) => {
    listRef.current = list;
    const bottom = contentInsetEndAdjustment.get();
    if (list && bottom > 0) list.reportContentInset({ bottom });
  };

  const items = scope.items;
  const getFixedItemSize = useCallback(
    (row: FeedRow) => {
      if (row.key === gapRowKey) return undefined;
      if (row.kind === "artifact") {
        const item = items.item(row.itemId);
        const render = item?.kind === "artifact" ? artifactHtmlRender(item) : null;
        return render ? htmlRenderRowHeight(htmlRenderFrameHeight(render, contentWidth)) : undefined;
      }
      return fixedWorkRowHeight(row, workRowSizing, feed.expansion);
    },
    [gapRowKey, items, contentWidth, workRowSizing, feed, detailRevision],
  );
  const { textSizeKey } = workRowSizing;
  const hasArtifacts = rows.some((row) => row.kind === "artifact");
  const previousRowGeometry = useRef({ textSizeKey, contentWidth, gapRowKey });
  useLayoutEffect(() => {
    const previous = previousRowGeometry.current;
    if (
      previous.textSizeKey === textSizeKey &&
      previous.contentWidth === contentWidth &&
      previous.gapRowKey === gapRowKey
    )
      return;
    previousRowGeometry.current = { textSizeKey, contentWidth, gapRowKey };
    if (previous.textSizeKey !== textSizeKey || previous.gapRowKey !== gapRowKey || hasArtifacts) {
      listRef.current?.clearCaches({ mode: "sizes" });
    }
  }, [textSizeKey, contentWidth, hasArtifacts, gapRowKey, listRef]);
  const listExtraData = useMemo(() => ({ gapRowKey, detailRevision }), [gapRowKey, detailRevision]);

  const hasQueued = rows.some((row) => row.kind === "queued-prompt");
  if (props.contentPresentation.kind === "away-host" && !hasQueued) {
    return (
      <View style={{ flex: 1, marginLeft: contentLeftInset, marginRight: contentRightInset }}>
        <AwayHostCard
          card={props.contentPresentation.card}
          topInset={topContentInset}
          bottomInset={bottomContentInset}
          horizontalPadding={horizontalPadding}
        />
      </View>
    );
  }
  if (props.contentPresentation.kind === "unavailable" && !hasQueued) {
    return (
      <View style={{ flex: 1, marginLeft: contentLeftInset, marginRight: contentRightInset }}>
        <FeedPlaceholder
          title={props.contentPresentation.title}
          detail={props.contentPresentation.detail}
          topInset={topContentInset}
          bottomInset={bottomContentInset}
          horizontalPadding={horizontalPadding}
        />
      </View>
    );
  }

  const content = (
    <PresentationSource identifier={presentationSourceId} style={{ flex: 1 }}>
      <View collapsable={false} className="flex-1" onLayout={handleViewportLayout}>
        <Animated.View
          className="flex-1"
          style={[feedRevealStyle, splitLayout && viewportWidth > 0 ? { width: viewportWidth } : undefined]}
        >
          <KeyboardAwareLegendList
            ref={attachList}
            dataKey={startedAsDraft || rows.length ? feedSessionKey : `empty/${feedSessionKey}`}
            style={{ flex: 1 }}
            applyWorkaroundForContentInsetHitTestBug
            {...(Platform.OS === "ios" ? { ScrollViewComponent: FeedScrollView } : {})}
            contentInsetAdjustmentBehavior="never"
            automaticallyAdjustsScrollIndicatorInsets={usesNativeAutomaticInsets}
            scrollIndicatorInsets={{ top: anchorTopInset, bottom: 0 }}
            {...(anchoredEndSpace ? { anchoredEndSpace } : {})}
            contentInsetEndAdjustment={props.contentInsetEndAdjustment}
            keyboardOffset={props.keyboardOffset}
            {...(usesNativeAutomaticInsets ? { contentInset: { top: anchorTopInset } } : {})}
            freeze={props.freeze}
            maintainScrollAtEnd={jumpReady || props.pauseEndFollow ? false : THREAD_FEED_MAINTAIN_SCROLL_AT_END}
            maintainScrollAtEndThreshold={THREAD_FEED_MAINTAIN_SCROLL_AT_END_THRESHOLD}
            maintainVisibleContentPosition
            data={rows}
            extraData={listExtraData}
            renderItem={renderFeedItem}
            viewabilityConfig={MEDIA_VIEWABILITY_CONFIG}
            keyExtractor={feedRowKey}
            getItemType={feedRowType}
            getFixedItemSize={getFixedItemSize}
            drawDistance={hasArtifacts ? 1400 : 500}
            {...(retainedMediaRowKey ? { alwaysRender: { keys: [retainedMediaRowKey] } } : {})}
            keyboardShouldPersistTaps="always"
            keyboardDismissMode="none"
            scrollsChildToFocus={false}
            keyboardLiftBehavior="whenAtEnd"
            {...(viewportHeight > 0 && viewportWidth > 0
              ? { estimatedListSize: { height: viewportHeight, width: viewportWidth } }
              : {})}
            scrollToOverflowEnabled
            estimatedItemSize={180}
            initialScrollAtEnd={!startedAsDraft}
            onReady={() => {
              if (!rows.length) return;
              setLoadedListKey(feedSessionKey);
              if (!settling) {
                finishOpening();
                reportMetrics(true);
                return;
              }
              reportMetrics(true);
              landingFallback.current = setTimeout(() => finishOpening(), 180);
            }}
            onLayout={handleMetricsChange}
            onItemSizeChanged={handleItemSizeChanged}
            {...openingGestures}
            onScroll={handleScroll}
            scrollEventThrottle={16}
            ListHeaderComponent={
              <>
                {usesNativeAutomaticInsets ? null : <View style={{ height: topContentInset }} />}
                {setupRowIndex < 0 ? setupNode : null}
                {props.historyControls ? <FeedLoadEarlierControl {...props.historyControls} /> : null}
                {origin ? <SessionOriginDivider origin={origin} iconColor={iconSubtleColor} /> : null}
              </>
            }
            ListFooterComponent={
              props.statusLines?.length || gapRowKey === null ? (
                <>
                  {gapRowKey === null ? gapNode : null}
                  {props.statusLines?.map((line) => (
                    <ThreadStatusLine key={line.key} line={line} iconColor={iconSubtleColor} />
                  ))}
                </>
              ) : null
            }
            contentContainerStyle={{
              ...(props.fitShortFeedToViewport ? { minHeight: "100%" } : {}),
              paddingTop: FEED_PADDING_TOP,
              paddingLeft: contentHorizontalPadding + contentLeftInset,
              paddingRight: contentHorizontalPadding + contentRightInset,
            }}
          />
        </Animated.View>
        {!props.suppressEmptyPlaceholder &&
        rows.length === 0 &&
        !props.worktreeSetup &&
        !summary.isWorking &&
        props.contentPresentation.kind === "ready" ? (
          <View
            pointerEvents="none"
            style={[StyleSheet.absoluteFill, { left: contentLeftInset, right: contentRightInset }]}
          >
            <FeedPlaceholder
              title={gt("No conversation yet")}
              detail={gt("Ask the agent to inspect the repo, run a command, or continue the active thread.")}
              topInset={topContentInset}
              bottomInset={bottomContentInset}
              horizontalPadding={horizontalPadding}
            />
          </View>
        ) : null}
        <VideoPreviewModal
          source={media.preview.video}
          onRequestClose={media.preview.closeVideo}
          onAttachFile={props.onAttachPreviewFile}
        />
        {setupDetailsOpen && props.worktreeSetup ? (
          <WorktreeSetupDetails {...props.worktreeSetup} onClose={() => setSetupDetailsSessionId(null)} />
        ) : null}
        <FilePreviewModal
          source={media.preview.file}
          onRequestClose={media.preview.closeFile}
          onAttachFile={props.onAttachPreviewFile}
        />
      </View>
    </PresentationSource>
  );
  return (
    <FrameReportScopeContext value={frameReportScope}>
      <ThreadHtmlPreviewsReady value={!settling}>
        <FeedRowScopeProvider value={scope}>
          <RowShellContext value={rowShell}>
            <DisclosureContext value={disclosureLayout}>
              <RowSlotsContext value={rowSlots}>{content}</RowSlotsContext>
            </DisclosureContext>
          </RowShellContext>
        </FeedRowScopeProvider>
      </ThreadHtmlPreviewsReady>
    </FrameReportScopeContext>
  );
});
