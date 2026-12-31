import { ProjectTourAnchor, WorkspaceTour } from "../onboarding/WorkspaceTour";
import { useOpenThreadInspector } from "./thread-inspector-navigation";
import { useSidebarWorkspaceTabs } from "../layout/workspace/useSystemWorkspaceTabBar";
import { useWorkspaceSearchMode, useWorkspaceTabControls } from "../layout/workspace/WorkspaceTabsContext";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import {
  foldUpdatesPreference,
  toolCallVisibilityPreference,
} from "@solus-mobile/features/preferences/device-preference-fields";
import { useNavigation } from "@react-navigation/native";
import { queuedRunEditBlockedReason } from "@solus-mobile/lib/client/queuedRunEdit";
import type { LegendListRef } from "@legendapp/list/react-native";
import { NativeLayoutObserver } from "../../native/NativeLayoutObserver";
import {
  deriveBottomControlInsets,
  deriveContentSideInsets,
  type NativeLayoutMetrics,
} from "../../lib/reserved-regions";
import {
  useHasRequestPanels,
  usePrivateInputActive,
  useShownPermission,
  useChildQuestion,
  useShownQuestion,
} from "./session-requests";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { useTranscriptItem } from "@solus-mobile/features/threads/use-transcript-items";
import {
  selectCanStopTurn,
  selectProvider,
  selectWorkingDirectory,
} from "@solus-mobile/features/conversation/meta-answers";
import { isSessionWorktreeSetup, worktreeSetupCardId } from "@solus/contracts/setup-card";
import { useHistoryControls, useHostConnectionView } from "./session-screen-answers";
import { sessionWorktreeSetup } from "./session-worktree-setup";
import { useRequestTurnStop } from "./use-request-turn-stop";
import { useHostCapability, useSessionComposer } from "./use-session-composer";
import { useThreadComposerError } from "./composer-errors";
import * as Haptics from "expo-haptics";
import { useCallback, useEffect, useRef, useState, useMemo, useSyncExternalStore } from "react";
import { useGT, useMessages } from "gt-react-native";
import {
  AppState,
  Keyboard,
  Platform,
  useWindowDimensions,
  View,
  type ViewInstance,
  type ViewStyle,
} from "react-native";
import { useAnimatedStyle, useSharedValue, type AnimatedStyle } from "react-native-reanimated";
import { useBarOverlap } from "../../components/ui/useBarInset";
import { useWorkspaceContentWidth } from "../layout/workspace-content-width";
import { useNativeWorkspaceColumnsSupported } from "../../native/NativeWorkspaceColumns";
import { useDeviceType, useNativeColumnLayoutMetrics } from "../../native/native-layout-metrics";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import {
  ANDROID_READING_MAX_WIDTH,
  CHAT_CONTENT_MAX_WIDTH,
  type LayoutVariant,
} from "../../lib/layout";
import { solus } from "../../runtime";
import { useListened } from "@solus-mobile/app/app-context";
import { ThreadBrowserFloat } from "../browser/ThreadBrowserFloat";
import { scopedThreadKey } from "../../lib/scopedEntities";
import {
  finishThreadMessageJump,
  pendingThreadMessageJump,
  subscribeThreadMessageJump,
} from "./threadMessageJump";
import { useStreamHaptics } from "./threadStreamHaptics";
import { useUsageLimitsOffered } from "./ComposerUsageLimits";
import { useBackgroundStatusLines } from "./use-background-status-line";
import { useComposerBottomInset } from "../../components/ComposerSurface";
import { COMPOSER_COLLAPSED_CHROME } from "./ThreadComposer";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { ThreadContentPresentation } from "./threadContentPresentation";
import { useOpenLinkedThread } from "./useOpenLinkedThread";
import { useGlobalVoiceInput } from "../voice-input/VoiceInputProvider";
import { subscribeKeyboardState } from "./session-keyboard-state";
import { ThreadJumpHistoryLoader } from "./SessionJumpHistoryLoader";
import { useSessionComposerInsets } from "./use-session-composer-insets";
import { useSessionSendActions } from "./use-session-send-actions";
import { SessionFeedArea } from "./SessionFeedArea";
import { SessionComposerOverlay } from "./SessionComposerOverlay";

export interface ThreadDetailScreenProps {
  readonly store: ConversationStore;
  readonly hostId: string;
  readonly sessionId: string;
  readonly inputKey: string;
  readonly shareFlowKey?: string;
  readonly operationLocked?: boolean;
  readonly contentPresentation: ThreadContentPresentation;
  readonly header?: React.ReactNode;
  readonly workspaceMissing?: boolean;
  readonly composerCards?: React.ReactNode;
  readonly draftMode?: {
    readonly withoutProject: boolean;
    readonly content: (
      headerInset: number,
      bottomInsetStyle: AnimatedStyle<Pick<ViewStyle, "bottom">>,
      viewportHeight: number,
      heroLayoutHeight: number,
    ) => React.ReactNode;
    readonly controls: (viewportHeight: number) => React.ReactNode;
    readonly editorRef: React.RefObject<ComposerEditorHandle | null>;
    readonly sendBlockedReason: string | null;
    readonly interactionLocked: boolean;
  };
  readonly layoutVariant?: LayoutVariant;
  readonly onHeaderMaterialVisibilityChange?: (visible: boolean) => void;
  readonly showContent?: boolean;
  readonly sessionTour?: { withoutProject: boolean; canOpenFiles: boolean };
}



export function ThreadDetailScreen(props: ThreadDetailScreenProps) {
  const projectAnchor = useRef<ViewInstance>(null);
  return (
    <ProjectTourAnchor value={projectAnchor}>
      <ThreadDetailBody
        key={scopedThreadKey(props.hostId, props.sessionId)}
        {...props}
      />
    </ProjectTourAnchor>
  );
}

function ThreadDetailBody(props: ThreadDetailScreenProps) {
  const gt = useGT();
  const messages = useMessages();
  const draftContent = props.draftMode?.content ?? null;
  const { store, hostId, sessionId } = props;
  const { controller } = store;
  const isDraftMode = Boolean(props.draftMode);
  const workingDirectory = useConversationMeta(store, selectWorkingDirectory);
  const historyControls = useHistoryControls(store);
  const connection = useHostConnectionView(hostId);
  const composer = useSessionComposer({
    store,
    hostId,
    sessionId,
    inputKey: props.inputKey,
    showingDraft: isDraftMode,
    shareFlowKey: props.shareFlowKey,
  });
  const composerKey = composer.composerKey;
  const queuedEdit = composer.edit;
  const savingQueuedEdit = queuedEdit?.saving === true;
  const canOperate = controller.mayDrive && !props.operationLocked;
  const canStopTurn = useConversationMeta(store, selectCanStopTurn);
  const canStop = !isDraftMode && canStopTurn && controller.mayDrive;
  const stopsTurnTarget = useHostCapability(hostId, (capabilities) => capabilities.stopSessionTurn === true);
  const requestStop = useRequestTurnStop(controller, stopsTurnTarget);
  const worktreeItem = useTranscriptItem(store, "setup:" + worktreeSetupCardId(sessionId));
  const worktreeCard = worktreeItem?.kind === "setup" && isSessionWorktreeSetup(worktreeItem.card, sessionId)
    ? worktreeItem.card
    : null;
  const [openedAt] = useState(Date.now);
  const worktreeSetup = useMemo(
    () => worktreeCard ? sessionWorktreeSetup(store, sessionId, worktreeCard, openedAt, controller.mayDrive) : null,
    [store, sessionId, worktreeCard, openedAt, controller.mayDrive],
  );
  const usesNativeWorkspaceColumns = useNativeWorkspaceColumnsSupported();
  const deviceType = useDeviceType();
  const workspace = useWorkspaceTabControls();
  const sidebarSearchActive = useWorkspaceSearchMode(
    deviceType === "duo-unfolded" ? workspace?.selectedTab : undefined,
  ) === "active";
  const [composerOwnsKeyboard, setComposerOwnsKeyboard] = useState(false);
  if (sidebarSearchActive && composerOwnsKeyboard) setComposerOwnsKeyboard(false);
  const navigation = useNavigation();
  const openLinkedThread = useOpenLinkedThread();
  const openInspector = useOpenThreadInspector();
  const { session: voiceInputSession } = useGlobalVoiceInput();
  useEffect(() => {
    if (isDraftMode || connection.phase !== "connected") return;
    solus.devices.ensureLoaded(hostId);
    solus.browser.ensureLoaded(hostId);
  }, [hostId, isDraftMode, connection.phase]);
  const browserTabs = useListened(solus.browser.changes, () =>
    solus.browser.sessionPages(hostId, sessionId),
  );
  const openBrowserPreview = (tabId?: string) => {
    Keyboard.dismiss();
    navigation.navigate("ThreadBrowserPreview", {
      environmentId: hostId,
      threadId: sessionId,
      ...(tabId === undefined ? {} : { tabId }),
    });
  };
  const [keyboardStateSuspect, setKeyboardStateSuspect] = useState(false);
  const ownedInputFocusedRef = useRef(false);
  useEffect(() => {
    if (Platform.OS !== "android") {
      return;
    }
    const subscription = AppState.addEventListener("change", (state) => {
      if (state === "active") {
        setKeyboardStateSuspect(!ownedInputFocusedRef.current);
      }
    });
    const stopKeyboardReports = subscribeKeyboardState(() => setKeyboardStateSuspect(false));
    return () => {
      subscription.remove();
      stopKeyboardReports();
    };
  }, []);
  const handleOwnedInputFocusChange = useCallback(
    (focused: boolean) => {
      ownedInputFocusedRef.current = focused;
      if (focused) {
        if (deviceType === "duo-folded" || deviceType === "duo-unfolded")
          setComposerOwnsKeyboard(true);
        setKeyboardStateSuspect(false);
      }
    },
    [deviceType],
  );
  const windowHeight = useWindowDimensions().height;
  const navigationHeaderHeight = useBarOverlap();
  const [screenMetrics, setScreenMetrics] = useState<NativeLayoutMetrics | null>(null);
  const columnMetrics = useNativeColumnLayoutMetrics();
  const nativeMetrics = usesNativeWorkspaceColumns ? columnMetrics : screenMetrics;
  const controlInsets = deriveBottomControlInsets(nativeMetrics);
  const shownPermission = useShownPermission(props.store);
  const ownQuestion = useShownQuestion(props.store);
  const childQuestion = useChildQuestion(hostId, sessionId);
  const askingChild = ownQuestion ? null : childQuestion;
  const shownQuestion = ownQuestion ?? childQuestion?.question ?? null;
  const hasRequestPanels = useHasRequestPanels(props.store);
  const privateInputActive = usePrivateInputActive(props.store);
  const selectedThreadKey = scopedThreadKey(hostId, sessionId);
  const composerError = useThreadComposerError(selectedThreadKey);
  const savedToolCallVisibility = useDevicePreference(solus.devicePreferences, toolCallVisibilityPreference);
  const showToolCalls = useListened(solus.personal.changes, () => solus.personal.current().showToolCalls);
  const toolCallVisibility = showToolCalls === false ? "hideAll" : (savedToolCallVisibility ?? "showAll");
  const foldsUpdates = useDevicePreference(solus.devicePreferences, foldUpdatesPreference) ?? false;
  const defaultComposerEditorRef = useRef<ComposerEditorHandle>(null);
  const composerEditorRef = props.draftMode?.editorRef ?? defaultComposerEditorRef;
  const editingRunId = queuedEdit?.runId ?? null;
  useEffect(() => {
    if (editingRunId === null) return;
    const frame = requestAnimationFrame(() => composerEditorRef.current?.focus());
    return () => cancelAnimationFrame(frame);
  }, [editingRunId, composerEditorRef]);
  const listRef = useRef<LegendListRef>(null);
  const feedTouchStartRef = useRef<{ pageX: number; pageY: number } | null>(null);
  const threadScope = useRef(new AbortController());
  const [anchorMessageId, setAnchorMessageId] = useState<string | null>(null);
  const [isAtEnd, setIsAtEnd] = useState<boolean | null>(null);
  const hasSidebarTabBar = useSidebarWorkspaceTabs() === "picker";
  const composerBottomInset = useComposerBottomInset();
  const composerKeyboardOffset = composerBottomInset;
  const contentPresentationKind = props.contentPresentation.kind;
  const [showFloatingStatus, setShowFloatingStatus] = useState(false);
  const statusLines = useBackgroundStatusLines(
    props.store,
    hostId,
    sessionId,
    contentPresentationKind === "ready",
  );
  const requestedJumpId = useSyncExternalStore(subscribeThreadMessageJump, () =>
    pendingThreadMessageJump(selectedThreadKey),
  );
  const jumpMessageId = requestedJumpId && controller.resolveHistoryJump(requestedJumpId);
  const collapsedComposerHeight =
    COMPOSER_COLLAPSED_CHROME +
      ((deviceType === "pad" || hasSidebarTabBar) ? 14 : 0) +
      composerBottomInset;
  const composerOverlapHeight = useSharedValue(collapsedComposerHeight);
  const handleComposerHeightChange = useCallback(
    (height: number) => {
      composerOverlapHeight.set(Math.round(height));
    },
    [composerOverlapHeight],
  );
  const [userInputToggle, setUserInputToggle] = useState<{
    readonly requestId: string;
    readonly collapsed: boolean;
  } | null>(null);
  const activeUserInputRequestId = shownQuestion?.questionId ?? null;
  const questionInFlow = Platform.OS === "android" && activeUserInputRequestId !== null;
  const composerSlotHidden =
    privateInputActive ||
    activeUserInputRequestId !== null;
  const pendingMessageEditBlocked =
    queuedRunEditBlockedReason(
      { openQuestionCount: activeUserInputRequestId === null ? 0 : 1 },
      messages,
    ) !== null;
  const provider = useConversationMeta(store, selectProvider);
  const usageLimitsOffered = useUsageLimitsOffered(hostId, provider);
  const [usageLimitsPanel, setUsageLimitsPanel] = useState<string | null>(null);
  const usageLimitsKey = [
    selectedThreadKey,
    provider,
    shownPermission?.questionId ?? shownQuestion?.questionId ?? "",
  ].join(":");
  if (usageLimitsPanel !== null && usageLimitsPanel !== usageLimitsKey) {
    setUsageLimitsPanel(null);
  }
  const usageLimitsShown = usageLimitsOffered && usageLimitsPanel === usageLimitsKey;
  const showUsageLimits = useCallback(() => setUsageLimitsPanel(usageLimitsKey), [usageLimitsKey]);
  const dismissUsageLimits = () => setUsageLimitsPanel(null);
  const {
    userInputCollapsed, usageLimitsOpen, isKeyboardVisible, keyboardStickyEnabled,
    estimatedOverlayHeight, composerMeasured, scrollCoordinator, screenWidth,
    handleScreenLayout, screenAreaHeight, draftViewportHeight, draftBottomInsetStyle,
    pendingUserInputMaxHeight, composerPanelsHeightStyle, approvalHeightStyle,
    handleComposerOverlayLayout, handleUsageLimitsLayout, usageLimitsMaxHeight,
    userInputCardProgress, userInputCardCoverage, userInputPanelsTop, userInputCardTop,
    composerPopoverHeight, reduceMotion, questionStatusSpace, combinedContentInsetEndAdjustment,
    floatingControlLift,
  } = useSessionComposerInsets(props, {
    userInputToggle, activeUserInputRequestId, usageLimitsShown, questionInFlow, deviceType,
    composerOwnsKeyboard, sidebarSearchActive, keyboardStateSuspect, collapsedComposerHeight,
    listRef, windowHeight, navigationHeaderHeight, draftContent, controlInsets,
    composerKeyboardOffset, composerBottomInset, showFloatingStatus, composerOverlapHeight,
    composerSlotHidden,
  });
  useEffect(() => {
    if (threadScope.current.signal.aborted) threadScope.current = new AbortController();
    const scope = threadScope.current;
    return () => {
      scope.abort();
      scrollCoordinator.reset();
      finishThreadMessageJump(selectedThreadKey);
    };
  }, [selectedThreadKey]);
  const handleToggleUserInputCollapsed = () => {
    if (activeUserInputRequestId === null) {
      return;
    }
    if (userInputCollapsed) {
      setUserInputToggle({ requestId: activeUserInputRequestId, collapsed: false });
    } else {
      Keyboard.dismiss();
      setUserInputToggle({ requestId: activeUserInputRequestId, collapsed: true });
    }
  };
  const screenAnchor = useRef<ViewInstance>(null);
  const promptAnchor = useRef<ViewInstance>(null);
  const showContent = props.showContent ?? true;
  const layoutVariant = props.layoutVariant ?? "compact";
  const isSplitLayout = layoutVariant !== "compact";
  const contentMaxWidth =
    Platform.OS === "android"
      ? ANDROID_READING_MAX_WIDTH
      : isSplitLayout
        ? CHAT_CONTENT_MAX_WIDTH
        : undefined;
  const workspaceContentWidth = useWorkspaceContentWidth();
  const composerWidthStyle = useAnimatedStyle(() =>
    isSplitLayout && workspaceContentWidth !== null
      ? {
          width: Math.max(
            0,
            workspaceContentWidth.value - controlInsets.left - controlInsets.right,
          ),
          right: undefined,
        }
      : { width: "auto", right: controlInsets.right },
  );
  const columnWidth = usesNativeWorkspaceColumns && isSplitLayout ? screenWidth : null;
  const columnComposerWidthStyle =
    columnWidth === null
      ? null
      : { width: Math.max(0, columnWidth - controlInsets.left - controlInsets.right) };
  useStreamHaptics(props.store);

  const {
    redirectsApproval, onSendMessageStable, draftControls, onEditQueuedPromptStable, feedScope,
    collapseComposer, onUseArtifactTemplateStable, onJumpedToMessageStable,
  } = useSessionSendActions(props, {
    shownQuestion, shownPermission, store, gt, composer, anchorMessageId,
    setAnchorMessageId, connection, composerEditorRef, defaultComposerEditorRef,
    contentPresentationKind, scrollCoordinator, setUsageLimitsPanel, reduceMotion, threadScope,
    draftViewportHeight, pendingMessageEditBlocked, hostId, toolCallVisibility, foldsUpdates,
    composerSlotHidden, savingQueuedEdit, voiceInputSession, composerKey, selectedThreadKey,
  });
  const rawContentSideInsets = deriveContentSideInsets(nativeMetrics);
  const contentSideInsets = useMemo(
    () => rawContentSideInsets,
    [rawContentSideInsets.left, rawContentSideInsets.right],
  );

  const handleScrollToEnd = () => {
    void Haptics.selectionAsync();
    scrollCoordinator.scrollToEnd(!reduceMotion);
  };

  const showScrollToEndButton = !props.draftMode && contentPresentationKind === "ready" && isAtEnd === false;
  const { themeAppearance } = useAppearancePreferences();
  const isDarkMode = themeAppearance === "dark";


  function sessionTour() {
    if (!showContent || !canOperate || connection.phase !== "connected" || props.shareFlowKey) return null;
    if (shownPermission || hasRequestPanels || composerSlotHidden) return null;
    if (isDraftMode) {
      if (!composerMeasured) return null;
      return (
        <WorkspaceTour
          section="draft"
          withoutProject={props.draftMode?.withoutProject}
          anchor={promptAnchor}
          onFinish={() => composerEditorRef.current?.focus()}
        />
      );
    }
    if (!props.sessionTour || contentPresentationKind !== "ready" || canStop) return null;
    return <WorkspaceTour section="session" anchor={screenAnchor} {...props.sessionTour} />;
  }

  return (
    <View ref={screenAnchor} className="flex-1" onLayout={handleScreenLayout}>
      {sessionTour()}
      {!usesNativeWorkspaceColumns ? <NativeLayoutObserver onChange={setScreenMetrics} /> : null}
      {requestedJumpId !== null && jumpMessageId !== null ? (
        <ThreadJumpHistoryLoader
          store={store}
          requestedJumpId={requestedJumpId}
          jumpMessageId={jumpMessageId}
          contentPresentationKind={contentPresentationKind}
          historyControls={historyControls}
          selectedThreadKey={selectedThreadKey}
        />
      ) : null}
      {showContent ? (
        <SessionFeedArea
          store={props.store}
          contentPresentation={props.contentPresentation}
          onHeaderMaterialVisibilityChange={props.onHeaderMaterialVisibilityChange}
          isDraftMode={isDraftMode}
          feedTouchStartRef={feedTouchStartRef}
          collapseComposer={collapseComposer}
          selectedThreadKey={selectedThreadKey}
          workingDirectory={workingDirectory}
          gt={gt}
          estimatedOverlayHeight={estimatedOverlayHeight}
          columnWidth={columnWidth}
          canOperate={canOperate}
          composerSlotHidden={composerSlotHidden}
          savingQueuedEdit={savingQueuedEdit}
          composer={composer}
          feedScope={feedScope}
          statusLines={statusLines}
          worktreeSetup={worktreeSetup}
          pendingMessageEditBlocked={pendingMessageEditBlocked}
          controller={controller}
          onEditQueuedPromptStable={onEditQueuedPromptStable}
          listRef={listRef}
          scrollCoordinator={scrollCoordinator}
          anchorMessageId={anchorMessageId}
          jumpMessageId={jumpMessageId}
          onJumpedToMessageStable={onJumpedToMessageStable}
          combinedContentInsetEndAdjustment={combinedContentInsetEndAdjustment}
          composerMeasured={composerMeasured}
          composerKeyboardOffset={composerKeyboardOffset}
          questionInFlow={questionInFlow}
          isKeyboardVisible={isKeyboardVisible}
          showFloatingStatus={showFloatingStatus}
          contentMaxWidth={contentMaxWidth}
          historyControls={historyControls}
          contentSideInsets={contentSideInsets}
          layoutVariant={layoutVariant}
          setIsAtEnd={setIsAtEnd}
          onUseArtifactTemplateStable={onUseArtifactTemplateStable}
        />
      ) : (
        <View className="flex-1" />
      )}
      {draftContent?.(
        navigationHeaderHeight,
        draftBottomInsetStyle,
        draftViewportHeight,
        screenAreaHeight - navigationHeaderHeight - collapsedComposerHeight - 24,
      )}

      {showContent ? (
        <ThreadBrowserFloat
          key={selectedThreadKey}
          environmentId={hostId}
          threadId={sessionId}
          tabs={browserTabs}
          top={navigationHeaderHeight + 8}
          onOpen={openBrowserPreview}
        />
      ) : null}

      {showContent ? (
        <SessionComposerOverlay
          promptAnchor={promptAnchor}
          store={store}
          draftMode={props.draftMode}
          composerCards={props.composerCards}
          workspaceMissing={props.workspaceMissing}
          keyboardStickyEnabled={keyboardStickyEnabled}
          composerPopoverHeight={composerPopoverHeight}
          questionStatusSpace={questionStatusSpace}
          handleComposerOverlayLayout={handleComposerOverlayLayout}
          floatingControlLift={floatingControlLift}
          composerPanelsHeightStyle={composerPanelsHeightStyle}
          pendingUserInputMaxHeight={pendingUserInputMaxHeight}
          usageLimitsOpen={usageLimitsOpen}
          handleUsageLimitsLayout={handleUsageLimitsLayout}
          usageLimitsMaxHeight={usageLimitsMaxHeight}
          userInputPanelsTop={userInputPanelsTop}
          approvalHeightStyle={approvalHeightStyle}
          userInputCollapsed={userInputCollapsed}
          userInputCardProgress={userInputCardProgress}
          userInputCardCoverage={userInputCardCoverage}
          userInputCardTop={userInputCardTop}
          questionInFlow={questionInFlow}
          controlInsets={controlInsets}
          composerKeyboardOffset={composerKeyboardOffset}
          composerSlotHidden={composerSlotHidden}
          columnComposerWidthStyle={columnComposerWidthStyle}
          isSplitLayout={isSplitLayout}
          composerWidthStyle={composerWidthStyle}
          contentMaxWidth={contentMaxWidth}
          hostId={hostId}
          sessionId={sessionId}
          contentPresentationKind={contentPresentationKind}
          hasRequestPanels={hasRequestPanels}
          shownPermission={shownPermission}
          shownQuestion={shownQuestion}
          askingChild={askingChild}
          isDarkMode={isDarkMode}
          canReadResult={isAtEnd === true && !sidebarSearchActive && !usageLimitsOpen && !props.operationLocked && !jumpMessageId}
          showScrollToEndButton={showScrollToEndButton}
          handleScrollToEnd={handleScrollToEnd}
          browserTabs={browserTabs}
          openBrowserPreview={openBrowserPreview}
          setShowFloatingStatus={setShowFloatingStatus}
          queuedEdit={queuedEdit}
          savingQueuedEdit={savingQueuedEdit}
          voiceInputSession={voiceInputSession}
          composerKey={composerKey}
          composer={composer}
          canOperate={canOperate}
          composerError={composerError}
          selectedThreadKey={selectedThreadKey}
          provider={provider}
          dismissUsageLimits={dismissUsageLimits}
          isDraftMode={isDraftMode}
          activeUserInputRequestId={activeUserInputRequestId}
          composerBottomInset={composerBottomInset}
          workingDirectory={workingDirectory}
          handleToggleUserInputCollapsed={handleToggleUserInputCollapsed}
          canStop={canStop}
          requestStop={requestStop}
          handleOwnedInputFocusChange={handleOwnedInputFocusChange}
          composerEditorRef={composerEditorRef}
          draftControls={draftControls}
          connection={connection}
          redirectsApproval={redirectsApproval}
          gt={gt}
          onSendMessageStable={onSendMessageStable}
          showUsageLimits={showUsageLimits}
          handleComposerHeightChange={handleComposerHeightChange}
        />
      ) : null}
    </View>
  );
}
