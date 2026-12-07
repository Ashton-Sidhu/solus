import type { QueuedThreadMessage } from "../../state/thread-outbox-model";
import { Platform } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { CommonActions, type NavigationProp, type ParamListBase } from "@react-navigation/native";
import { abortComposerDraftOperations } from "../../state/composerDraftOperations";
import {
  appendComposerDraftAttachments,
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
  scheduleUnusedComposerAttachmentCleanup,
  type ComposerDraftContent,
} from "../../state/use-composer-drafts";
import { submittedThreadParams } from "./thread-route-state";

export async function submitNewTaskDraft(
  navigation: Pick<NavigationProp<ParamListBase>, "dispatch">,
  draftKey: string,
  submittedText: string,
  message: QueuedThreadMessage,
  enqueue: (message: QueuedThreadMessage) => Promise<void> | null,
  isCurrent?: () => boolean,
  options?: {
    readonly deferKeyboardDismiss?: boolean;
    readonly content?: ComposerDraftContent;
    readonly onSaveError?: (error: unknown) => void;
  },
) {
  const saved = enqueue(message);
  if (saved === null) return null;
  if (!options?.deferKeyboardDismiss && Platform.OS === "ios" && KeyboardController.isVisible()) {
    void KeyboardController.dismiss().catch(() => {});
  }
  if (options?.onSaveError) {
    const content = options.content ?? message;
    abortComposerDraftOperations(draftKey);
    const draft = getComposerDraftSnapshot(draftKey);
    if (draft.text === submittedText) {
      clearComposerDraftContent(draftKey, {
        clearModelSelection: true,
        clearWorkspaceSelection: true,
        deferAttachmentCleanup: true,
      });
    }
    void saved.then(
      () => {
        if (isCurrent?.() === false) return;
        navigation.dispatch(CommonActions.setParams(submittedThreadParams(message.environmentId, message.threadId)));
        scheduleUnusedComposerAttachmentCleanup(draft.attachments);
      },
      (error: unknown) => {
        if (isCurrent?.() === false) return;
        void mergeComposerDraftContent(draftKey, { ...content, attachments: [] }).catch(options.onSaveError);
        appendComposerDraftAttachments(draftKey, content.attachments, { restore: true });
        options.onSaveError?.(error);
      },
    );
    return message.messageId;
  }
  await saved;
  if (isCurrent?.() === false) return null;
  navigation.dispatch(CommonActions.setParams(submittedThreadParams(message.environmentId, message.threadId)));
  abortComposerDraftOperations(draftKey);
  const draft = getComposerDraftSnapshot(draftKey);
  if (draft.text !== submittedText) return message.messageId;
  clearComposerDraftContent(draftKey, {
    clearModelSelection: true,
    clearWorkspaceSelection: true,
    deferAttachmentCleanup: true,
  });
  scheduleUnusedComposerAttachmentCleanup(draft.attachments);
  return message.messageId;
}
