import { ChildThreadApprovals } from "./ChildThreadApprovals";
import { UsageLimitRecoveryCard } from "./UsageLimitRecoveryCard";
import { deriveBottomControlInsets } from "../../lib/reserved-regions";
import { permissionTakesFeedback, useShownPermission, useShownQuestion, type ChildQuestion } from "./session-requests";
import { AppText } from "../../components/ui/AppText";
import { RequestCards, RequestPanels } from "./RequestCards";
import {
  selectProvider,
  selectWorkingDirectory,
} from "@solus-mobile/features/conversation/meta-answers";
import { useHostConnectionView } from "./session-screen-answers";
import { useRequestTurnStop } from "./use-request-turn-stop";
import { useSessionComposer } from "./use-session-composer";
import { PromptTourAnchor } from "../onboarding/WorkspaceTour";
import { SessionComposer } from "./SessionComposer";
import { clearThreadComposerError, useThreadComposerError } from "./composer-errors";
import { T, Var, useGT } from "gt-react-native";
import { Platform, View, type ViewInstance, type ViewStyle } from "react-native";
import { KeyboardStickyView } from "react-native-keyboard-controller";
import Animated, { FadeInDown, FadeOut, useAnimatedStyle } from "react-native-reanimated";
import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import { solus } from "../../runtime";
import { PendingApprovalCard } from "./PendingApprovalCard";
import { ComposerErrorNotice } from "./ComposerErrorNotice";
import { ManagedRuntimeModeNotice } from "./ManagedRuntimeModeNotice";
import { ComposerUsageLimits } from "./ComposerUsageLimits";
import { PendingUserInputCard } from "./PendingUserInputCard";
import { FLOATING_WORKING_CONTROL_COVERAGE } from "./floating-working-control";
import { SessionFloatingControl } from "./SessionFloatingControl";
import { ComposerPopoverHost } from "./ComposerPopoverHost";
import { ComposerQueuedEditBanner } from "./ComposerQueuedEdit";
import { ContinueOnHostNotice } from "./ContinueOnHostNotice";
import type { ThreadContentPresentation } from "./threadContentPresentation";
import { useGlobalVoiceInput } from "../voice-input/VoiceInputProvider";
import { USAGE_LIMITS_PANEL_GAP, type SessionComposerInsets } from "./use-session-composer-insets";
import type { SessionSendActions } from "./use-session-send-actions";
import type { ThreadDetailScreenProps } from "./ThreadDetailScreen";

const ComposerPanels = Platform.OS === "android" ? Animated.ScrollView : Animated.View;

export function SessionComposerOverlay(
  props: Pick<
    ThreadDetailScreenProps,
    "store" | "draftMode" | "composerCards" | "workspaceMissing"
  > &
    Pick<SessionComposerInsets, "keyboardStickyEnabled" | "composerPopoverHeight" | "questionStatusSpace" | "handleComposerOverlayLayout" | "floatingControlLift" | "composerPanelsHeightStyle" | "pendingUserInputMaxHeight" | "usageLimitsOpen" | "handleUsageLimitsLayout" | "usageLimitsMaxHeight" | "userInputPanelsTop" | "approvalHeightStyle" | "userInputCollapsed" | "userInputCardProgress" | "userInputCardCoverage" | "userInputCardTop"> & {
    readonly promptAnchor: React.RefObject<ViewInstance | null>;
    readonly questionInFlow: boolean;
    readonly controlInsets: ReturnType<typeof deriveBottomControlInsets>;
    readonly composerKeyboardOffset: number;
    readonly composerSlotHidden: boolean;
    readonly columnComposerWidthStyle: { width: number } | null;
    readonly isSplitLayout: boolean;
    readonly composerWidthStyle: ReturnType<typeof useAnimatedStyle<ViewStyle>>;
    readonly contentMaxWidth: number | undefined;
    readonly hostId: string;
    readonly sessionId: string;
    readonly contentPresentationKind: ThreadContentPresentation["kind"];
    readonly hasRequestPanels: boolean;
    readonly shownPermission: ReturnType<typeof useShownPermission>;
    readonly shownQuestion: ReturnType<typeof useShownQuestion>;
    readonly askingChild: ChildQuestion | null;
    readonly isDarkMode: boolean;
    readonly canReadResult: boolean;
    readonly showScrollToEndButton: boolean;
    readonly handleScrollToEnd: () => void;
    readonly browserTabs: ReturnType<typeof solus.browser.pagesOf>;
    readonly openBrowserPreview: (tabId?: string) => void;
    readonly setShowFloatingStatus: (shown: boolean) => void;
    readonly queuedEdit: ReturnType<typeof useSessionComposer>["edit"];
    readonly savingQueuedEdit: boolean;
    readonly voiceInputSession: ReturnType<typeof useGlobalVoiceInput>["session"];
    readonly composerKey: string;
    readonly composer: ReturnType<typeof useSessionComposer>;
    readonly canOperate: boolean;
    readonly composerError: ReturnType<typeof useThreadComposerError>;
    readonly selectedThreadKey: string;
    readonly provider: ReturnType<typeof selectProvider>;
    readonly dismissUsageLimits: () => void;
    readonly isDraftMode: boolean;
    readonly activeUserInputRequestId: string | null;
    readonly composerBottomInset: number;
    readonly workingDirectory: ReturnType<typeof selectWorkingDirectory>;
    readonly handleToggleUserInputCollapsed: () => void;
    readonly canStop: boolean;
    readonly requestStop: ReturnType<typeof useRequestTurnStop>;
    readonly handleOwnedInputFocusChange: (focused: boolean) => void;
    readonly composerEditorRef: React.RefObject<ComposerEditorHandle | null>;
    readonly draftControls: React.ReactNode;
    readonly connection: ReturnType<typeof useHostConnectionView>;
    readonly redirectsApproval: boolean;
    readonly gt: ReturnType<typeof useGT>;
    readonly onSendMessageStable: SessionSendActions["onSendMessageStable"];
    readonly showUsageLimits: () => void;
    readonly handleComposerHeightChange: (height: number) => void;
  },
) {
  const {
    keyboardStickyEnabled, composerPopoverHeight, questionStatusSpace,
    handleComposerOverlayLayout, floatingControlLift, composerPanelsHeightStyle,
    pendingUserInputMaxHeight, usageLimitsOpen, handleUsageLimitsLayout, usageLimitsMaxHeight,
    userInputPanelsTop, approvalHeightStyle, userInputCollapsed, userInputCardProgress,
    userInputCardCoverage, userInputCardTop, questionInFlow, controlInsets,
    composerKeyboardOffset, composerSlotHidden, columnComposerWidthStyle, isSplitLayout,
    composerWidthStyle, contentMaxWidth, hostId, sessionId, contentPresentationKind,
    hasRequestPanels, shownPermission, shownQuestion, askingChild, isDarkMode, showScrollToEndButton,
    handleScrollToEnd, browserTabs, openBrowserPreview, setShowFloatingStatus, queuedEdit,
    savingQueuedEdit, voiceInputSession, composerKey, composer, canOperate, composerError,
    selectedThreadKey, provider, dismissUsageLimits, isDraftMode, activeUserInputRequestId,
    composerBottomInset, workingDirectory, handleToggleUserInputCollapsed, canStop, requestStop,
    handleOwnedInputFocusChange, composerEditorRef, draftControls, connection,
    redirectsApproval, gt, onSendMessageStable, showUsageLimits, handleComposerHeightChange,
    store,
  } = props;
  return (
    <KeyboardStickyView
      enabled={keyboardStickyEnabled}
      pointerEvents="box-none"
      style={
        questionInFlow
          ? {
              marginLeft: controlInsets.left,
              marginRight: controlInsets.right,
              marginBottom: controlInsets.bottom,
            }
          : { position: "absolute", bottom: 0, left: 0, right: 0, top: 0 }
      }
      offset={{ closed: 0, opened: composerKeyboardOffset }}
    >
      <ComposerPopoverHost
        hidden={composerSlotHidden}
        popoverHeight={composerPopoverHeight}
        inFlow={questionInFlow}
      >
        {
}
        <Animated.View
          pointerEvents="box-none"
          style={
            questionInFlow
              ? (columnComposerWidthStyle ?? (isSplitLayout ? composerWidthStyle : undefined))
              : columnComposerWidthStyle
                ? [
                    {
                      position: "absolute",
                      bottom: controlInsets.bottom,
                      left: controlInsets.left,
                      paddingTop: FLOATING_WORKING_CONTROL_COVERAGE,
                    },
                    columnComposerWidthStyle,
                  ]
                : [
                    {
                      position: "absolute",
                      bottom: controlInsets.bottom,
                      left: controlInsets.left,
                      right: controlInsets.right,
                      paddingTop: FLOATING_WORKING_CONTROL_COVERAGE,
                    },
                    composerWidthStyle,
                  ]
          }
        >
          {
}
          {questionInFlow ? (
            <Animated.View pointerEvents="none" style={questionStatusSpace} />
          ) : null}
          {
}
          <View onLayout={handleComposerOverlayLayout} className="w-full">
            <View className="w-full self-center" style={{ maxWidth: contentMaxWidth }}>
              <SessionFloatingControl
                store={store}
                hostId={hostId}
                sessionId={sessionId}
                isDraft={Boolean(props.draftMode)}
                contentPresentationKind={contentPresentationKind}
                requestShown={hasRequestPanels || shownPermission !== null || shownQuestion !== null}
                colorScheme={isDarkMode ? "dark" : "light"}
                lift={floatingControlLift}
                canReadResult={props.canReadResult}
                showScrollToEnd={showScrollToEndButton}
                onScrollToEnd={handleScrollToEnd}
                browserTabCount={browserTabs.length}
                onOpenBrowser={openBrowserPreview}
                onShownChange={setShowFloatingStatus}
              />
              <ComposerPanels
                className="w-full"
                style={Platform.OS === "android" ? composerPanelsHeightStyle : undefined}
                keyboardShouldPersistTaps="handled"
                nestedScrollEnabled
              >
                {queuedEdit !== null ? (
                  <Animated.View
                    className="shrink-0"
                    entering={FadeInDown.duration(180)}
                    exiting={FadeOut.duration(120)}
                  >
                    <ComposerQueuedEditBanner
                      saving={savingQueuedEdit}
                      onCancel={() => {
                        voiceInputSession.cancel(composerKey);
                        composer.cancelEdit();
                      }}
                    />
                  </Animated.View>
                ) : null}
                {props.draftMode ? null : (
                  <ContinueOnHostNotice store={store} />
                )}
                <UsageLimitRecoveryCard store={store} />
                {props.draftMode ? null : (
                <ChildThreadApprovals
                  hostId={hostId}
                  sessionId={sessionId}
                  maxHeight={pendingUserInputMaxHeight}
                />
                )}
                {canOperate ? (
                  <ManagedRuntimeModeNotice store={store} />
                ) : null}
                {composerError !== null ? (
                  <Animated.View
                    className="shrink-0"
                    entering={FadeInDown.duration(180)}
                    exiting={FadeOut.duration(120)}
                  >
                    <ComposerErrorNotice
                      message={composerError}
                      onDismiss={() => clearThreadComposerError(selectedThreadKey)}
                    />
                  </Animated.View>
                ) : null}
                {usageLimitsOpen ? (
                  <Animated.View
                    className="shrink-0 px-4"
                    style={{ paddingBottom: USAGE_LIMITS_PANEL_GAP }}
                    onLayout={handleUsageLimitsLayout}
                    entering={FadeInDown.duration(220)}
                    exiting={FadeOut.duration(140)}
                  >
                    <ComposerUsageLimits
                      hostId={hostId}
                      provider={provider}
                      maxHeight={usageLimitsMaxHeight}
                      onClose={dismissUsageLimits}
                    />
                  </Animated.View>
                ) : null}
                <RequestCards store={store} draft={isDraftMode} />
                {props.composerCards}
                {hasRequestPanels || shownPermission || shownQuestion ? (
                  <Animated.View
                    className="shrink-0 gap-3 px-4 pb-3"
                    style={
                      activeUserInputRequestId !== null
                        ? { paddingBottom: composerBottomInset }
                        : undefined
                    }
                    onLayout={
                      Platform.OS === "ios"
                        ? (event) => userInputPanelsTop.set(event.nativeEvent.layout.y)
                        : undefined
                    }
                    entering={FadeInDown.duration(220)}
                    exiting={FadeOut.duration(140)}
                  >
                    {hasRequestPanels ? (
                      <Animated.ScrollView
                        style={approvalHeightStyle}
                        keyboardShouldPersistTaps="handled"
                        nestedScrollEnabled
                        contentContainerClassName="gap-2"
                      >
                        <RequestPanels store={store} />
                      </Animated.ScrollView>
                    ) : null}
                    {shownPermission ? (
                      <Animated.ScrollView
                        key={shownPermission.questionId}
                        style={approvalHeightStyle}
                        keyboardShouldPersistTaps="handled"
                        nestedScrollEnabled
                      >
                        <PendingApprovalCard store={store} permission={shownPermission} />
                      </Animated.ScrollView>
                    ) : null}
                    {shownQuestion && askingChild ? (
                      <AppText numberOfLines={1} className="px-1 font-t3-bold text-sm text-foreground">
                        <T>
                          <Var>{askingChild.title}</Var> asks
                        </T>
                      </AppText>
                    ) : null}
                    {shownQuestion ? (
                      <PendingUserInputCard
                        key={askingChild ? askingChild.store.controller.run.sessionId : sessionId}
                        store={askingChild?.store ?? store}
                        question={shownQuestion}
                        composerKey={composerKey}
                        workspaceRoot={askingChild ? askingChild.workspaceRoot : workingDirectory}
                        maxHeight={pendingUserInputMaxHeight}
                        collapsed={userInputCollapsed}
                        onToggleCollapsed={handleToggleUserInputCollapsed}
                        onStopTurn={askingChild ? undefined : canStop ? requestStop : undefined}
                        cardProgress={userInputCardProgress}
                        cardCoverage={userInputCardCoverage}
                        onLayout={
                          Platform.OS === "ios"
                            ? (event) => userInputCardTop.set(event.nativeEvent.layout.y)
                            : undefined
                        }
                        onInputFocusChange={handleOwnedInputFocusChange}
                      />
                    ) : null}
                  </Animated.View>
                ) : null}
              </ComposerPanels>
            </View>

            <View style={composerSlotHidden ? { display: "none" } : undefined}>
              <PromptTourAnchor value={props.promptAnchor}>
                  <SessionComposer
                    store={store}
                    hostId={hostId}
                    sessionId={sessionId}
                    actions={composer}
                    isDraft={isDraftMode}
                    canOperate={canOperate}
                    editorRef={composerEditorRef}
                    contentMaxWidth={contentMaxWidth}
                    draftControls={draftControls}
                    connectionState={connection.phase}
                    hostLabel={connection.label}
                    requestShown={shownPermission !== null || shownQuestion !== null}
                    redirectsApproval={redirectsApproval}
                    permissionTakesFeedback={shownPermission !== null && permissionTakesFeedback(shownPermission)}
                    canStop={canStop}
                    onStop={requestStop}
                    sendBlockedReason={
                      props.draftMode
                        ? props.draftMode.sendBlockedReason
                        : props.workspaceMissing ? gt("Choose a replacement folder to continue.") : null
                    }
                    interactionLocked={props.draftMode?.interactionLocked}
                    hidden={composerSlotHidden}
                    bottomInset={composerBottomInset}
                    onSend={onSendMessageStable}
                    onShowUsageLimits={showUsageLimits}
                    onHeightChange={handleComposerHeightChange}
                    onEditorFocusChange={handleOwnedInputFocusChange}
                  />
              </PromptTourAnchor>
            </View>
          </View>
        </Animated.View>
      </ComposerPopoverHost>
    </KeyboardStickyView>
  );
}
