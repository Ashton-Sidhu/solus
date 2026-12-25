import {
  canEditQueuedPrompt,
  type QueueAttachment,
  type SessionQueueMutation,
} from "@solus/contracts/session-queue";
import type { QueuedPromptSnapshot } from "@solus/contracts/types";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { queuedComposer, queuedComposerContext } from "@solus-mobile/features/composer/composer-send";
import { restoreAttachmentOnlyBootstrapPrompt } from "@solus-mobile/lib/shared/composerContextReferences";
import { referencedComposerContext } from "../../lib/composerContext";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { queueChatAttachment } from "./upload-images";
import { sessionPromptText } from "./session-prompt";
import type { ComposerDraft } from "./composer-drafts";
import {
  beginQueuedRunEdit,
  getQueuedRunEdit,
  keptQueuedEditAttachments,
  resolveQueuedEditPayload,
  type QueuedRunEdit,
} from "./queued-edit";

export type ResolveHostPath = (path: string, refresh?: boolean) => Promise<string>;

export function hostQueueAttachments(entry: QueuedPromptSnapshot): readonly QueueAttachment[] {
  return (
    entry.attachments ?? [
      ...(entry.imageRefs ?? []).map((r, i) => ({
        ...r,
        id: String(i),
        type: "image" as const,
        name: r.name ?? "Image",
      })),
      ...(entry.images ?? []).map((r, i) => ({
        ...r,
        id: "inline-" + i,
        type: "image" as const,
        name: "Image",
      })),
    ]
  );
}

export function beginHostQueuedRunEdit(
  store: ConversationStore,
  queueId: string,
  resolvePath: ResolveHostPath,
): boolean {
  const { controller } = store;
  if (!controller.mayDrive) return false;
  const meta = store.metaSnapshotOf();
  if (meta.questions.some((question) => !question.expired)) return false;
  const entry = meta.queue.entries.find((item) => item.queueId === queueId);
  if (!entry || !canEditQueuedPrompt(entry)) return false;
  const sessionId = controller.run.sessionId;
  const threadKey = scopedThreadKey(controller.hostId, sessionId);
  if (getQueuedRunEdit(threadKey)?.runId === queueId) return false;
  const context = queuedComposerContext(entry.composer);
  beginQueuedRunEdit(
    threadKey,
    {
      runId: queueId,
      messageId: entry.clientPromptId ?? queueId,
      originalText: context ? (entry.composer?.text ?? entry.text) : entry.text,
      context,
      hostRevision: entry.revision ?? 0,
      existingAttachments: hostQueueAttachments(entry).map((attachment) =>
        queueChatAttachment(attachment, resolvePath, sessionId),
      ),
      hostInitialModel: entry.provider && entry.modelConfig
        ? { provider: entry.provider, modelConfig: entry.modelConfig }
        : undefined,
      recoverHostModel: ({ provider, modelConfig }) => {
        if (!controller.mayDrive || provider === "opencode") return;
        if (controller.policy.providerDenial(provider)) return;
        if (modelConfig.modelId && controller.policy.modelDenial(provider, modelConfig.modelId)) return;
        controller.pickProvider(provider);
        controller.updateRun({
          model: modelConfig.modelId ?? undefined,
          reasoningEffort: modelConfig.reasoningEffort,
          fastMode: modelConfig.fastMode,
        });
      },
    },
    store,
  );
  return true;
}

export function hostQueuedEditMutation(
  edit: QueuedRunEdit,
  entry: QueuedPromptSnapshot,
  draft: Pick<ComposerDraft, "text" | "context" | "attachments">,
  uploads: readonly QueueAttachment[],
): Extract<SessionQueueMutation, { kind: "edit" }> {
  const draftContext = referencedComposerContext(draft.text, draft.context);
  const kept = keptQueuedEditAttachments(edit, draftContext);
  const { context } = resolveQueuedEditPayload({
    edit, draftContext, draftAttachments: draft.attachments, uploaded: uploads,
  });
  const mutation = {
    kind: "edit" as const,
    selection: edit.hostModelSelection,
    ...((context || entry.composer) && { composer: context ? queuedComposer(draft.text, context) : null }),
    queueId: edit.runId,
    revision: edit.hostRevision,
    text: restoreAttachmentOnlyBootstrapPrompt(
      sessionPromptText(draft.text, context),
      kept.length + uploads.length > 0,
    ),
  };
  if (!edit.removedExistingAttachment && kept === edit.existingAttachments && uploads.length === 0) return mutation;
  const keptIds = new Set(kept.map((attachment) => attachment.id));
  const attachments = [
    ...hostQueueAttachments(entry).filter((attachment) => keptIds.has(attachment.id)),
    ...uploads,
  ];
  return {
    ...mutation,
    attachments,
    attachmentContext: attachments
      .filter((attachment) => attachment.type !== "image")
      .map((attachment) => attachment.context ?? `[Attached file: ${attachment.hostPath}]`)
      .join("\n"),
    imageRefs: attachments.flatMap((attachment) =>
      attachment.type === "image" && attachment.hostPath && !attachment.dataUrl
        ? [{ hostPath: attachment.hostPath, name: attachment.name, mimeType: attachment.mimeType || "image/png" }]
        : [],
    ),
    images: attachments.flatMap((attachment) =>
      attachment.type === "image" && attachment.dataUrl
        ? [{ dataUrl: attachment.dataUrl, mimeType: attachment.mimeType || "image/png" }]
        : [],
    ),
  };
}

export function saveHostQueuedRunEdit(
  store: ConversationStore,
  edit: QueuedRunEdit,
  draft: ComposerDraft,
  uploads: readonly QueueAttachment[],
) {
  const entry = store.metaSnapshotOf().queue.entries.find((item) => item.queueId === edit.runId);
  if (!entry) throw new Error("This message already left the queue.");
  return store.controller.changeQueue(hostQueuedEditMutation(edit, entry, draft, uploads));
}
