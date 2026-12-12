import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import * as Dialog from "../../components/ui/Dialog";
import type { LegendListRef } from "@legendapp/list/react-native";
import {
  appendCodexArtifactTemplateUsePrompt,
  type CodexArtifactTemplate,
} from "@solus-mobile/lib/shared/codexArtifactTemplates";
import {
  permissionTakesFeedback,
  sendPermissionFeedback,
  useShownPermission,
  useShownQuestion,
} from "./session-requests";
import { selectIsBusy } from "@solus-mobile/features/conversation/meta-answers";
import type { FollowUpAction } from "@solus-mobile/features/composer/composer-send";
import { useHostConnectionView } from "./session-screen-answers";
import { resolveConversationImage } from "./session-media";
import { beginHostQueuedRunEdit } from "./queued-edit-host";
import { useSessionComposer, type BeforeDispatch } from "./use-session-composer";
import { useCallback, useEffect, useEffectEvent, useLayoutEffect, useMemo } from "react";
import { useGT } from "gt-react-native";
import { m } from "../../i18n/messages";
import { Platform } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import {
  captureComposerDraftInsertion,
  getComposerDraftSnapshot,
  insertComposerDraftText,
} from "./composer-drafts";
import { assistantCitationDraftWithinLimit } from "../../lib/composerContext";
import { finishThreadMessageJump } from "./threadMessageJump";
import type { FeedRowScope } from "./rows/feed-row-scope";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { ThreadContentPresentation } from "./threadContentPresentation";
import { resolveThreadFeedSubmissionAnchor } from "./thread-feed-scroll-position";
import { type SubmissionScrollSession } from "./use-thread-scroll-coordinator";
import { useGlobalVoiceInput } from "../voice-input/VoiceInputProvider";
import { voiceInputBlocksSubmission } from "../voice-input/voice-controller";
import type { SessionComposerInsets } from "./use-session-composer-insets";
import type { ThreadDetailScreenProps } from "./ThreadDetailScreen";

export function useSessionSendActions(
  props: Pick<ThreadDetailScreenProps, "draftMode">,
  inputs: {
    readonly shownQuestion: ReturnType<typeof useShownQuestion>;
    readonly shownPermission: ReturnType<typeof useShownPermission>;
    readonly store: ConversationStore;
    readonly gt: ReturnType<typeof useGT>;
    readonly composer: ReturnType<typeof useSessionComposer>;
    readonly listRef: React.RefObject<LegendListRef | null>;
    readonly anchorMessageId: string | null;
    readonly setAnchorMessageId: React.Dispatch<React.SetStateAction<string | null>>;
    readonly connection: ReturnType<typeof useHostConnectionView>;
    readonly composerEditorRef: React.RefObject<ComposerEditorHandle | null>;
    readonly defaultComposerEditorRef: React.RefObject<ComposerEditorHandle | null>;
    readonly contentPresentationKind: ThreadContentPresentation["kind"];
    readonly scrollCoordinator: SessionComposerInsets["scrollCoordinator"];
    readonly setUsageLimitsPanel: React.Dispatch<React.SetStateAction<string | null>>;
    readonly reduceMotion: boolean;
    readonly threadScope: React.RefObject<AbortController>;
    readonly draftViewportHeight: number;
    readonly pendingMessageEditBlocked: boolean;
    readonly hostId: string;
    readonly toolCallVisibility: Parameters<ConversationStore["feed"]["setVisibility"]>[0];
    readonly composerSlotHidden: boolean;
    readonly savingQueuedEdit: boolean;
    readonly voiceInputSession: ReturnType<typeof useGlobalVoiceInput>["session"];
    readonly composerKey: string;
    readonly selectedThreadKey: string;
  },
) {
  const {
    shownQuestion, shownPermission, store, gt, composer, listRef, anchorMessageId,
    setAnchorMessageId, connection, composerEditorRef, defaultComposerEditorRef,
    contentPresentationKind, scrollCoordinator, setUsageLimitsPanel, reduceMotion, threadScope,
    draftViewportHeight, pendingMessageEditBlocked, hostId, toolCallVisibility,
    composerSlotHidden, savingQueuedEdit, voiceInputSession, composerKey, selectedThreadKey,
  } = inputs;
  const redirectsApproval =
    shownQuestion === null && shownPermission !== null && permissionTakesFeedback(shownPermission);
  const handleSendMessage = useEffectEvent(async (
    followUp?: FollowUpAction,
    stillSendable?: () => boolean,
    advance?: boolean,
  ) => {
    const scope = threadScope.current.signal;
    const hasUserMessage = store.feed.summary().hasPrompt;
    const hasStartedTurn = selectIsBusy(store.metaSnapshotOf()) || store.feed.summary().hasRows;
    const feedbackTarget = redirectsApproval ? shownPermission : null;
    const declineBeforeDispatch: BeforeDispatch | undefined =
      feedbackTarget
        ? async (text, hasAttachmentsOrContext) => {
            if (scope.aborted || stillSendable?.() === false) return false;
            if (hasAttachmentsOrContext) {
              Dialog.alert(
                gt("Approval feedback"),
                gt("Send approval feedback without attachments or added context."),
              );
              return false;
            }
            return (await sendPermissionFeedback(store, feedbackTarget, text))
              ? ("responded" as const)
              : false;
          }
        : undefined;
    let dismissingKeyboard = false;
    const submissionScroll: { current: SubmissionScrollSession | null } = { current: null };
    const wasDraft = Boolean(props.draftMode);
    const contentBeforeSend = listRef.current?.getState().contentLength;
    let firstPromptAnchor: string | null = null;
    const discardFailedSubmission = () => {
      if (firstPromptAnchor !== null && !scope.aborted) {
        setAnchorMessageId((current) => current === firstPromptAnchor ? null : current);
      }
      submissionScroll.current?.cancel();
      submissionScroll.current = null;
    };
    const messageId = await composer.send(followUp, shownPermission, declineBeforeDispatch, (submittedMessageId) => {
      if (scope.aborted) return;
      if (anchorMessageId === null && !(wasDraft && Platform.OS === "ios")) {
        firstPromptAnchor = resolveThreadFeedSubmissionAnchor({
          currentAnchorMessageId: null,
          submittedMessageId,
          hasStartedTurn,
          hasUserMessage,
          queuedMessageCount: store.metaSnapshotOf().queue.entries.length,
          deliveryDeferred: connection.phase !== "connected",
        });
        if (firstPromptAnchor !== null) setAnchorMessageId(firstPromptAnchor);
      }
      if (Platform.OS === "ios") {
        if (wasDraft && !KeyboardController.isVisible()) {
          (composerEditorRef.current ?? defaultComposerEditorRef.current)?.blur();
        }
        if ((hasUserMessage || wasDraft) && KeyboardController.isVisible()) {
          dismissingKeyboard = true;
        }
      }
      const followSubmission =
        contentPresentationKind === "ready" &&
        (dismissingKeyboard || !wasDraft || firstPromptAnchor === submittedMessageId);
      if (dismissingKeyboard || followSubmission) {
        submissionScroll.current = scrollCoordinator.beginSubmission({
          dismissKeyboard: dismissingKeyboard,
          followSubmission,
        });
      }
    }, advance).catch((error) => {
      discardFailedSubmission();
      throw error;
    });
    if (messageId === null || scope.aborted) {
      discardFailedSubmission();
      return messageId;
    }

    setUsageLimitsPanel(null);

    if (!dismissingKeyboard && !(wasDraft && Platform.OS === "ios")) {
      (composerEditorRef.current ?? defaultComposerEditorRef.current)?.blur();
    }
    submissionScroll.current?.finish({
      contentBaseline: contentBeforeSend ?? 0,
      reduceMotion,
      scope,
    });
    return messageId;
  });
  const onSendMessageStable = useCallback(
    (followUp?: FollowUpAction, stillSendable?: () => boolean, advance?: boolean) =>
      handleSendMessage(followUp, stillSendable, advance),
    [],
  );
  const draftControlsOf = props.draftMode?.controls;
  const draftControls = useMemo(
    () => draftControlsOf?.(draftViewportHeight),
    [draftControlsOf, draftViewportHeight],
  );

  const handleEditQueuedPrompt = useEffectEvent((queueId: string) => {
    if (pendingMessageEditBlocked) return;
    let edited = false;
    try {
      edited = beginHostQueuedRunEdit(store, queueId, (path, refresh) =>
        resolveConversationImage(store, path, refresh).then((image) => image.uri),
      );
    } catch (error) {
      Dialog.alert(
        gt("Could not edit message"),
        errorDisplayMessage(error, m) ?? gt("Please try again."),
      );
      return;
    }
    if (edited) composerEditorRef.current?.focus();
  });
  const onEditQueuedPromptStable = useCallback(
    (queueId: string) => handleEditQueuedPrompt(queueId),
    [],
  );
  const feedScope = useMemo<FeedRowScope>(
    () => ({
      openedAt: Date.now(),
      hostId,
      sessionId: store.controller.run.sessionId,
      items: store,
      feed: store.feed,
      store,
    }),
    [hostId, store],
  );
  useLayoutEffect(() => {
    store.feed.setVisibility(toolCallVisibility);
  }, [store, toolCallVisibility]);

  const collapseComposer = () => {
    composerEditorRef.current?.blur();
  };

  const canCiteAssistantText =
    !composerSlotHidden &&
    !savingQueuedEdit &&
    !props.draftMode?.interactionLocked &&
    !(
      voiceInputSession.ownerKey === composerKey &&
      voiceInputBlocksSubmission(voiceInputSession.controller.currentState)
    );
  const handleQuoteInReply = useEffectEvent((quoted: string) => {
    if (!canCiteAssistantText) return;
    const target = captureComposerDraftInsertion(composerKey);
    const prefix = target.start > 0 && !/\n\n$/.test(target.text.slice(0, target.start)) ? "\n\n" : "";
    const value = `${prefix}${quoted.trim().split("\n").map((line) => `> ${line}`).join("\n")}\n\n`;
    const text = target.text.slice(0, target.start) + value + target.text.slice(target.end);
    if (!assistantCitationDraftWithinLimit(text)) {
      Dialog.alert(
        gt("Could not add quote"),
        gt(
          "This quote would make the message too long to send. Shorten the draft or select less text.",
        ),
      );
      return;
    }
    insertComposerDraftText(composerKey, value, target);
    defaultComposerEditorRef.current?.focus();
  });
  useEffect(() => store.onQuoteInReply((quoted) => handleQuoteInReply(quoted)), [store]);

  const handleUseArtifactTemplate = useEffectEvent((template: CodexArtifactTemplate) => {
    const draftMessage = getComposerDraftSnapshot(composerKey).text;
    const nextDraft = appendCodexArtifactTemplateUsePrompt(draftMessage, template);
    if (nextDraft !== draftMessage) composer.changeDraftText(nextDraft);
    requestAnimationFrame(() => {
      composerEditorRef.current?.focus();
      composerEditorRef.current?.setSelection({ start: nextDraft.length, end: nextDraft.length });
    });
  });
  const onUseArtifactTemplateStable = useCallback(
    (template: CodexArtifactTemplate) => handleUseArtifactTemplate(template),
    [],
  );
  const onJumpedToMessageStable = useCallback(
    () => finishThreadMessageJump(selectedThreadKey),
    [selectedThreadKey],
  );
  return {
    redirectsApproval, onSendMessageStable, draftControls, onEditQueuedPromptStable, feedScope,
    collapseComposer, onUseArtifactTemplateStable, onJumpedToMessageStable,
  };
}

export type SessionSendActions = ReturnType<typeof useSessionSendActions>;
