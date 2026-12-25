import { CommonActions, type NavigationProp, type ParamListBase } from "@react-navigation/native";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { PickedFile } from "@solus-mobile/features/conversation/lib/attachments";
import { queuedComposer } from "@solus-mobile/features/composer/composer-send";
import type { DraftComposerAttachment } from "../../lib/composerImages";
import { solus } from "../../runtime";
import {
  abortComposerDraftOperations,
  appendComposerDraftAttachments,
  clearComposerDraftContent,
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
  scheduleUnusedComposerAttachmentCleanup,
  type ComposerDraft,
} from "./composer-drafts";
import { sessionPromptText } from "./session-prompt";
import { submittedThreadParams } from "./thread-route-state";

export function draftAttachmentFile(attachment: DraftComposerAttachment): PickedFile {
  return {
    draftAttachmentId: attachment.id,
    uri: attachment.fileUri ?? (attachment.type === "image" ? attachment.previewUri : attachment.fileUri),
    name: attachment.name,
    mimeType: attachment.mimeType,
    size: attachment.sizeBytes,
  };
}

export function submitComposerDraft(input: {
  readonly store: ConversationStore;
  readonly draftKey: string;
  readonly draft: ComposerDraft;
  readonly delivery: "queue" | "steer" | undefined;
  readonly newTask: Pick<NavigationProp<ParamListBase>, "dispatch"> | null;
  readonly isCurrent: () => boolean;
  readonly onSubmitted?: (messageId: string) => void;
  readonly onAccepted?: () => void;
  readonly report: (error: unknown) => void;
}): string | null {
  const { store, draftKey, draft, isCurrent, report } = input;
  const { controller } = store;
  const text = draft.text.trim();
  const files = draft.attachments.map(draftAttachmentFile);
  if (files.length) void controller.attach(files).catch(report);
  const prompt = sessionPromptText(text, draft.context);
  let submission: ReturnType<typeof controller.submit>;
  try {
    submission = controller.submit(prompt, {
      ...(input.onAccepted && { onAccepted: input.onAccepted }),
      ...(input.onSubmitted && { onSubmitted: input.onSubmitted }),
      ...(draft.context && { queueComposer: queuedComposer(text, draft.context) }),
      showsPendingText: !draft.context && !prompt.trimStart().startsWith("/"),
      delivery: input.delivery,
    });
  } catch (error) {
    report(error);
    return null;
  }
  if (submission.messageId === null) {
    void submission.delivered.catch(report);
    return null;
  }
  solus.connectRequests.dismiss(controller.hostId, controller.run.sessionId);
  const { saved: queued } = submission;
  void submission.delivered.catch(async (error: unknown) => {
    if (await queued.catch(() => false)) report(error);
  });
  const saved = queued.then((ok) => {
    if (!ok) throw new Error("Check the attachments and try again.");
  });
  const newTask = input.newTask;
  let sent = draft.attachments;
  if (newTask) {
    abortComposerDraftOperations(draftKey);
    const current = getComposerDraftSnapshot(draftKey);
    sent = current.attachments;
    if (current.text === draft.text) {
      clearComposerDraftContent(draftKey, {
        clearWorkspaceSelection: true,
        deferAttachmentCleanup: true,
      });
    }
  } else {
    clearComposerDraftContent(draftKey, { deferAttachmentCleanup: true });
  }
  void saved.then(
    () => {
      if (!isCurrent()) return;
      if (newTask) {
        newTask.dispatch(
          CommonActions.setParams(submittedThreadParams(controller.hostId, controller.run.sessionId)),
        );
      }
      scheduleUnusedComposerAttachmentCleanup(sent);
    },
    (error: unknown) => {
      if (!isCurrent()) return;
      mergeComposerDraftContent(draftKey, { ...draft, attachments: [] });
      appendComposerDraftAttachments(draftKey, draft.attachments, { restore: true });
      report(error);
    },
  );
  return submission.messageId;
}
