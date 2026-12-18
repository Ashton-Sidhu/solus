import { PreviewImageAttachment } from "../../components/ui/FilePreviewSession";
import type { WorktreeSetupCardProps } from "./worktree-setup-card";
import type { LegendListRef } from "@legendapp/list/react-native";
import { deriveContentSideInsets } from "../../lib/reserved-regions";
import { type CodexArtifactTemplate } from "@solus-mobile/lib/shared/codexArtifactTemplates";
import { selectWorkingDirectory } from "@solus-mobile/features/conversation/meta-answers";
import { useHistoryControls } from "./session-screen-answers";
import { useSessionComposer } from "./use-session-composer";
import { useGT } from "gt-react-native";
import { Platform, View, type GestureResponderEvent } from "react-native";
import {
  WorkspaceSettledContentWidthContext,
  useWorkspaceSettledContentWidth,
} from "../layout/workspace-content-width";
import { RenderErrorBoundary, RenderFailureView } from "../../components/RenderErrorBoundary";
import { type LayoutVariant } from "../../lib/layout";
import { FLOATING_WORKING_CONTROL_COVERAGE } from "./floating-working-control";
import { useBackgroundStatusLines } from "./use-background-status-line";
import { NATIVE_LIQUID_GLASS_SUPPORTED } from "../../native/native-glass";
import { SessionFeed } from "./SessionFeed";
import type { FeedRowScope } from "./rows/feed-row-scope";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { WorkspaceMutationIdProvider } from "./WorkspaceMutationIdProvider";
import type { SharedValue } from "react-native-reanimated";
import { FEED_END_GAP, type SessionComposerInsets } from "./use-session-composer-insets";
import type { ThreadDetailScreenProps } from "./ThreadDetailScreen";

function ColumnWidth(props: { readonly width: number | null; readonly children: React.ReactNode }) {
  const inherited = useWorkspaceSettledContentWidth();
  return (
    <WorkspaceSettledContentWidthContext value={props.width ?? inherited}>
      {props.children}
    </WorkspaceSettledContentWidthContext>
  );
}

export function SessionFeedArea(
  props: Pick<
    ThreadDetailScreenProps,
    "store" | "contentPresentation" | "onHeaderMaterialVisibilityChange"
  > & {
    readonly isDraftMode: boolean;
    readonly feedTouchStartRef: React.RefObject<{ pageX: number; pageY: number } | null>;
    readonly collapseComposer: () => void;
    readonly selectedThreadKey: string;
    readonly workingDirectory: ReturnType<typeof selectWorkingDirectory>;
    readonly gt: ReturnType<typeof useGT>;
    readonly estimatedOverlayHeight: number;
    readonly columnWidth: number | null;
    readonly canOperate: boolean;
    readonly composerSlotHidden: boolean;
    readonly savingQueuedEdit: boolean;
    readonly composer: ReturnType<typeof useSessionComposer>;
    readonly feedScope: FeedRowScope;
    readonly statusLines: ReturnType<typeof useBackgroundStatusLines>;
    readonly worktreeSetup: WorktreeSetupCardProps | null;
    readonly pendingMessageEditBlocked: boolean;
    readonly controller: ConversationStore["controller"];
    readonly onEditQueuedPromptStable: (queueId: string) => void;
    readonly listRef: React.RefObject<LegendListRef | null>;
    readonly scrollCoordinator: SessionComposerInsets["scrollCoordinator"];
    readonly anchorMessageId: string | null;
    readonly jumpMessageId: string | null;
    readonly onJumpedToMessageStable: () => void;
    readonly combinedContentInsetEndAdjustment: SharedValue<number>;
    readonly composerMeasured: boolean;
    readonly composerKeyboardOffset: number;
    readonly questionInFlow: boolean;
    readonly isKeyboardVisible: boolean;
    readonly showFloatingStatus: boolean;
    readonly contentMaxWidth: number | undefined;
    readonly historyControls: ReturnType<typeof useHistoryControls>;
    readonly contentSideInsets: ReturnType<typeof deriveContentSideInsets>;
    readonly layoutVariant: LayoutVariant;
    readonly setIsAtEnd: (isAtEnd: boolean) => void;
    readonly onUseArtifactTemplateStable: (template: CodexArtifactTemplate) => void;
  },
) {
  const {
    isDraftMode, feedTouchStartRef, collapseComposer, selectedThreadKey, workingDirectory, gt,
    estimatedOverlayHeight, columnWidth, canOperate, composerSlotHidden, savingQueuedEdit,
    composer, feedScope, statusLines, worktreeSetup, pendingMessageEditBlocked, controller,
    onEditQueuedPromptStable, listRef, scrollCoordinator, anchorMessageId, jumpMessageId,
    onJumpedToMessageStable, combinedContentInsetEndAdjustment, composerMeasured,
    composerKeyboardOffset, questionInFlow, isKeyboardVisible, showFloatingStatus,
    contentMaxWidth, historyControls, contentSideInsets, layoutVariant, setIsAtEnd,
    onUseArtifactTemplateStable,
  } = props;
  const handleFeedTouchStart = (event: GestureResponderEvent) => {
    feedTouchStartRef.current = {
      pageX: event.nativeEvent.pageX,
      pageY: event.nativeEvent.pageY,
    };
  };

  const handleFeedTouchMove = (event: GestureResponderEvent) => {
    const start = feedTouchStartRef.current;
    if (!start) {
      return;
    }
    const deltaX = event.nativeEvent.pageX - start.pageX;
    const deltaY = event.nativeEvent.pageY - start.pageY;
    if (Math.hypot(deltaX, deltaY) > 8) {
      feedTouchStartRef.current = null;
    }
  };

  const handleFeedTouchEnd = () => {
    if (feedTouchStartRef.current) {
      collapseComposer();
    }
    feedTouchStartRef.current = null;
  };

  const handleFeedTouchCancel = () => {
    feedTouchStartRef.current = null;
  };

  return (
    <View
      style={{ flex: 1 }}
      pointerEvents={isDraftMode ? "none" : "auto"}
      onTouchStart={isDraftMode ? undefined : handleFeedTouchStart}
      onTouchMove={isDraftMode ? undefined : handleFeedTouchMove}
      onTouchEnd={isDraftMode ? undefined : handleFeedTouchEnd}
      onTouchCancel={isDraftMode ? undefined : handleFeedTouchCancel}
    >
      <View
        pointerEvents="none"
        className={
          Platform.OS === "android"
            ? "absolute inset-0 bg-thread-canvas"
            : "absolute inset-0 bg-screen"
        }
      />
      <RenderErrorBoundary
        key={selectedThreadKey}
        resetKeys={[workingDirectory]}
        renderFallback={(fallback) => (
          <RenderFailureView
            {...fallback}
            title={gt("The conversation couldn't be displayed")}
            bottomInset={estimatedOverlayHeight}
          />
        )}
      >
        <WorkspaceMutationIdProvider store={props.store}>
          <ColumnWidth width={columnWidth}>
            <PreviewImageAttachment
              value={
                canOperate && !composerSlotHidden && !savingQueuedEdit
                  ? composer.attachPreviewImage
                  : undefined
              }
            >
              <SessionFeed
                scope={feedScope}
                workspaceRoot={workingDirectory}
                suppressEmptyPlaceholder={isDraftMode}
                statusLines={statusLines}
                worktreeSetup={worktreeSetup}
                onEditQueuedPrompt={
                  pendingMessageEditBlocked || !controller.mayDrive
                    ? null
                    : onEditQueuedPromptStable
                }
                contentPresentation={props.contentPresentation}
                listRef={listRef}
                freeze={scrollCoordinator.freeze}
                submissionMotion={scrollCoordinator.submissionMotion}
                anchorMessageId={anchorMessageId}
                jumpToMessageId={jumpMessageId}
                onJumpedToMessage={onJumpedToMessageStable}
                contentInsetEndAdjustment={combinedContentInsetEndAdjustment}
                composerInsetReady={composerMeasured}
                pauseEndFollow={scrollCoordinator.pauseEndFollow}
                onUserDrag={scrollCoordinator.interrupt}
                keyboardOffset={composerKeyboardOffset}
                fitShortFeedToViewport={questionInFlow && !isKeyboardVisible}
                contentBottomInset={
                  questionInFlow
                    ? 0
                    : estimatedOverlayHeight +
                      (showFloatingStatus ? FLOATING_WORKING_CONTROL_COVERAGE : FEED_END_GAP)
                }
                contentMaxWidth={contentMaxWidth}
                historyControls={historyControls}
                contentSideInsets={contentSideInsets}
                layoutVariant={layoutVariant}
                usesAutomaticContentInsets={NATIVE_LIQUID_GLASS_SUPPORTED}
                onHeaderMaterialVisibilityChange={props.onHeaderMaterialVisibilityChange}
                onIsAtEndChange={setIsAtEnd}
                onAttachPreviewFile={
                  canOperate && !composerSlotHidden && !savingQueuedEdit
                    ? composer.attachPreviewFile
                    : undefined
                }
                onUseArtifactTemplate={onUseArtifactTemplateStable}
              />
            </PreviewImageAttachment>
          </ColumnWidth>
        </WorkspaceMutationIdProvider>
      </RenderErrorBoundary>
    </View>
  );
}
