import { CommandId, GuestMessageId, MessageId, RunId, type EnvironmentId, type OrchestrationMessageContext, type ThreadId } from "@t3tools/contracts";
import type { QueueAttachment, SessionQueueMutation } from "@solus/contracts/session-queue";
import type { QueuedPromptSnapshot } from "@solus/contracts/types";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { restoreAttachmentOnlyBootstrapPrompt } from "@t3tools/shared/composerContextReferences";
import { Atom } from "effect/reactivity";
import { scopedThreadKey } from "../lib/scopedEntities";
import { beginQueuedRunEdit, getQueuedRunEdit, keptQueuedEditAttachments, resolveQueuedEditPayload, type QueuedRunEdit } from "../state/queued-run-edit";
import type { ComposerDraft } from "../state/use-composer-drafts";
import { referencedComposerContext } from "../lib/composerContext";
import { queuedComposer, queuedComposerContext } from "./queued-composer";
import { sessionPromptText } from "./review-prompt";
import { queueChatAttachment } from "./upload-images";

function hostQueueAttachments(entry: QueuedPromptSnapshot): readonly QueueAttachment[] {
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

/** A queued suggestion as T3's guest message: the queue names the guest, and
 *  offers Remove but no Edit (docs/plans/turn-request.md §4). */
function hostQueueContext(entry: QueuedPromptSnapshot): OrchestrationMessageContext | undefined {
  if (!entry.suggestedBy) return undefined;
  return {
    version: 1,
    guest: {
      guestMessageId: GuestMessageId.make(entry.clientPromptId ?? entry.queueId),
      name: entry.suggestedBy.displayName,
      text: entry.text,
    },
    records: [],
  };
}

export function hostQueueMessage(
  environmentId: EnvironmentId,
  threadId: ThreadId,
  entry: QueuedPromptSnapshot,
  resolvePath: (path: string, refresh?: boolean) => Promise<string>,
) {
  const context = hostQueueContext(entry);
  return {
    environmentId,
    threadId,
    commandId: CommandId.make(entry.queueId),
    messageId: MessageId.make(entry.clientPromptId ?? entry.queueId),
    text: entry.text,
    createdAt: new Date(entry.enqueuedAt).toISOString(),
    attachments: [],
    ...(context && { context }),
    hostQueue: {
      queueId: entry.queueId,
      revision: entry.revision ?? 0,
      attachments: hostQueueAttachments(entry).map((attachment) =>
        queueChatAttachment(attachment, resolvePath),
      ),
    },
  };
}

const hostQueuedRuns = Atom.family((store: ConversationStore) =>
  Atom.make((get) => {
    const read = () =>
      store.metaSnapshotOf().queue.entries.map((entry) => ({
        id: RunId.make(entry.queueId),
        status: "queued",
      }));
    get.addFinalizer(store.meta.subscribe(() => get.setSelf(read())));
    return read();
  }),
);

export function beginHostQueuedRunEdit(
  store: ConversationStore,
  target: { readonly environmentId: EnvironmentId; readonly threadId: ThreadId },
  queueId: string,
  resolvePath: (path: string, refresh?: boolean) => Promise<string>,
): boolean {
  const { environmentId, threadId } = target;
  const { controller } = store;
  if (
    !store.controller.mayDrive ||
    store.controller.hostId !== environmentId ||
    store.controller.run.sessionId !== threadId
  ) return false;
  const meta = store.metaSnapshotOf();
  if (meta.questions.some((question) => !question.expired)) return false;
  const entry = meta.queue.entries.find((item) => item.queueId === queueId);
  // A guest's suggestion keeps the guest's words; the host refuses its edit too.
  if (!entry || entry.suggestedBy) return false;
  const threadKey = scopedThreadKey(environmentId, threadId);
  if (getQueuedRunEdit(threadKey)?.runId === queueId) return false;
  const message = hostQueueMessage(environmentId, threadId, entry, resolvePath);
  const context = queuedComposerContext(entry.composer);
  beginQueuedRunEdit(
    threadKey,
    {
      runId: RunId.make(queueId),
      messageId: message.messageId,
      originalText: context ? (entry.composer?.text ?? message.text) : message.text,
      context,
      hostRevision: message.hostQueue.revision,
      existingAttachments: message.hostQueue.attachments,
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
    hostQueuedRuns(store),
  );
  return true;
}

/** Solus keeps the original host files and sends the revision that the composer opened. */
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
    revision: edit.hostRevision ?? 0,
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
  return store.controller.changeQueue(
    hostQueuedEditMutation(edit, entry, draft, uploads),
  );
}
