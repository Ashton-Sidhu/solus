import type { QueueAttachment, QueuedModelSelection } from "@solus/contracts/session-queue";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { ComposerContext } from "@solus-mobile/features/composer/composer-context";
import { KeyedListeners } from "@solus-mobile/lib/listeners";
import { useCallback, useSyncExternalStore } from "react";
import { msg } from "gt-react-native";
import { stripAttachmentOnlyBootstrapPrompt } from "@solus-mobile/lib/shared/composerContextReferences";
import {
  collectComposerInlineTokens,
  restoreTrailingTokenSpace,
} from "@solus-mobile/lib/shared/composerInlineTokens";
import { markdownMathRanges } from "@solus-mobile/lib/shared/markdownMath";
import { collectComposerModelMentions } from "@solus-mobile/lib/client/composerModelMentions";
import { resolveQueuedEditExit } from "@solus-mobile/lib/client/queuedRunEdit";

import { m } from "../../i18n/messages";
import { referencedComposerContext, uploadedComposerContext } from "../../lib/composerContext";
import type { queueChatAttachment } from "./upload-images";
import { setThreadComposerError } from "./composer-errors";
import {
  abortComposerDraftOperations,
  clearComposerDraft,
  getComposerDraftSnapshot,
  mergeComposerDraftContent,
  removeComposerDraftAttachment,
  setComposerDraftContext,
  setComposerDraftText,
} from "./composer-drafts";

export type QueuedEditAttachment = ReturnType<typeof queueChatAttachment>;

export type QueuedEditUpload = QueueAttachment & {
  readonly previewUri: string;
  readonly draftAttachmentId?: string;
};

export interface QueuedRunEdit {
  readonly hostRevision: number;
  readonly hostInitialModel?: QueuedModelSelection;
  readonly hostModelSelection?: QueuedModelSelection;
  readonly recoverHostModel?: (selection: QueuedModelSelection) => void;
  readonly runId: string;
  readonly messageId: string;
  readonly originalText: string;
  readonly existingAttachments: ReadonlyArray<QueuedEditAttachment>;
  readonly context?: ComposerContext;
  readonly removedExistingAttachment?: true;
  readonly uploads: ReadonlyArray<QueuedEditUpload>;
  readonly picking: boolean;
  readonly saving: boolean;
}

export type QueuedRunEditStart = Omit<QueuedRunEdit, "uploads" | "picking" | "saving">;

interface EditWatch {
  readonly store: ConversationStore;
  readonly runId: string;
  cancel: (() => void) | null;
}

const QUEUED_EDIT_DRAFT_MARKER = "~queued-edit~";
const edits = new Map<string, QueuedRunEdit>();
const watches = new Map<string, EditWatch>();
const editChanges = new KeyedListeners();

export function queuedEditDraftKey(threadKey: string, runId: string): string {
  return `${threadKey}${QUEUED_EDIT_DRAFT_MARKER}${runId}`;
}

export function isQueuedEditDraftKey(draftKey: string): boolean {
  return draftKey.includes(QUEUED_EDIT_DRAFT_MARKER);
}

function writeEdit(threadKey: string, edit: QueuedRunEdit | null): void {
  if (edit === null) {
    if (!edits.delete(threadKey)) return;
  } else {
    edits.set(threadKey, edit);
  }
  editChanges.notify(threadKey);
}

function updateEdit(threadKey: string, change: (edit: QueuedRunEdit) => QueuedRunEdit): void {
  const edit = edits.get(threadKey);
  if (edit !== undefined) writeEdit(threadKey, change(edit));
}

function unwatch(watch: EditWatch): void {
  watch.cancel?.();
  watch.cancel = null;
}

function stopWatch(threadKey: string): void {
  const watch = watches.get(threadKey);
  if (watch === undefined) return;
  unwatch(watch);
  watches.delete(threadKey);
}

function watchQueue(threadKey: string, watch: EditWatch): void {
  const check = () => {
    if (watches.get(threadKey) !== watch || watch.cancel === null) return;
    const queued = watch.store
      .metaSnapshotOf()
      .queue.entries.some((entry) => entry.queueId === watch.runId);
    if (queued) return;
    unwatch(watch);
    watches.delete(threadKey);
    const edit = edits.get(threadKey);
    if (edit === undefined || edit.runId !== watch.runId) return;
    writeEdit(threadKey, null);
    exitQueuedRunEdit(threadKey, edit);
  };
  watch.cancel = watch.store.meta.subscribe(check);
  check();
}

export function getQueuedRunEdit(threadKey: string | null): QueuedRunEdit | null {
  return threadKey === null ? null : (edits.get(threadKey) ?? null);
}

export function composerDraftKeyOf(threadKey: string, inputKey: string): string {
  const edit = edits.get(threadKey);
  return edit ? queuedEditDraftKey(threadKey, edit.runId) : inputKey;
}

export function activeComposerDraftKey(
  threadKey: string,
  requestedKey: string,
  edit: QueuedRunEdit | null,
): string {
  if (requestedKey === threadKey) return threadKey;
  return edit !== null && queuedEditDraftKey(threadKey, edit.runId) === requestedKey
    ? requestedKey
    : threadKey;
}

const quiet = () => () => {};

export function useQueuedRunEdit(threadKey: string | null): QueuedRunEdit | null {
  const subscribe = useCallback(
    (listener: () => void) =>
      threadKey === null ? quiet() : editChanges.subscribe(threadKey, listener),
    [threadKey],
  );
  const read = () => getQueuedRunEdit(threadKey);
  return useSyncExternalStore(subscribe, read, read);
}

function exitQueuedRunEdit(threadKey: string, edit: QueuedRunEdit): void {
  const editDraftKey = queuedEditDraftKey(threadKey, edit.runId);
  const editDraft = getComposerDraftSnapshot(editDraftKey);
  const threadDraft = getComposerDraftSnapshot(threadKey);
  const editRestorable = editDraft.text.trim().length > 0 || editDraft.attachments.length > 0;
  const recovery = resolveQueuedEditExit({
    editChanged:
      editDraft.text !== edit.originalText ||
      editDraft.attachments.length > 0 ||
      edit.removedExistingAttachment === true ||
      edit.hostModelSelection !== undefined,
    threadDraftEmpty:
      editRestorable &&
      threadDraft.text.trim().length === 0 &&
      threadDraft.attachments.length === 0,
  });
  if (recovery === "kept") {
    if (edit.hostModelSelection) edit.recoverHostModel?.(edit.hostModelSelection);
    mergeComposerDraftContent(threadKey, {
      text: editDraft.text,
      attachments: editDraft.attachments,
      ...(editDraft.context ? { context: editDraft.context } : {}),
    });
  }
  clearComposerDraft(editDraftKey, { deferAttachmentCleanup: recovery === "kept" });
  if (recovery === "clean") return;
  setThreadComposerError(
    threadKey,
    recovery === "kept"
      ? m(msg("That message already started. Your edit is back in the composer."))
      : m(msg("That message already started, so the edit was discarded.")),
  );
}

export function beginQueuedRunEdit(
  threadKey: string,
  edit: QueuedRunEditStart,
  store: ConversationStore,
): void {
  const previous = getQueuedRunEdit(threadKey);
  if (previous !== null && previous.runId !== edit.runId) {
    clearComposerDraft(queuedEditDraftKey(threadKey, previous.runId));
  }
  abortComposerDraftOperations(threadKey);
  const draftKey = queuedEditDraftKey(threadKey, edit.runId);
  const originalText = restoreTrailingTokenSpace(
    stripAttachmentOnlyBootstrapPrompt(edit.originalText),
    (text) => [
      ...collectComposerInlineTokens(text, { findMath: markdownMathRanges }),
      ...collectComposerModelMentions(text).filter((mention) =>
        /\s/u.test(text[mention.end] ?? ""),
      ),
    ],
  );
  clearComposerDraft(draftKey);
  setComposerDraftText(draftKey, originalText);
  setComposerDraftContext(draftKey, edit.context);
  stopWatch(threadKey);
  writeEdit(threadKey, { ...edit, originalText, uploads: [], picking: false, saving: false });
  const watch: EditWatch = { store, runId: edit.runId, cancel: null };
  watches.set(threadKey, watch);
  watchQueue(threadKey, watch);
}

export function selectQueuedRunModel(
  threadKey: string,
  draftKey: string,
  selection: QueuedModelSelection,
): void {
  updateEdit(threadKey, (edit) =>
    queuedEditDraftKey(threadKey, edit.runId) === draftKey
      ? { ...edit, hostModelSelection: selection }
      : edit,
  );
}

export function removeQueuedRunEditAttachment(threadKey: string, attachmentId: string): void {
  const edit = getQueuedRunEdit(threadKey);
  if (edit === null) return;
  removeComposerDraftAttachment(queuedEditDraftKey(threadKey, edit.runId), attachmentId);
  updateEdit(threadKey, (edit) => ({
    ...edit,
    removedExistingAttachment: true,
    existingAttachments: edit.existingAttachments.filter(
      (attachment) => attachment.id !== attachmentId,
    ),
  }));
}

export function setQueuedEditPicking(threadKey: string, runId: string, picking: boolean): void {
  updateEdit(threadKey, (edit) =>
    edit.runId === runId && edit.picking !== picking ? { ...edit, picking } : edit,
  );
}

export function changeQueuedEditUploads(
  threadKey: string,
  runId: string,
  change: (uploads: ReadonlyArray<QueuedEditUpload>) => ReadonlyArray<QueuedEditUpload>,
): void {
  updateEdit(threadKey, (edit) =>
    edit.runId === runId ? { ...edit, uploads: change(edit.uploads) } : edit,
  );
}

export function endQueuedRunEdit(
  threadKey: string,
  options?: { readonly deferAttachmentCleanup?: boolean },
): void {
  const edit = getQueuedRunEdit(threadKey);
  if (edit === null || edit.saving) return;
  clearComposerDraft(queuedEditDraftKey(threadKey, edit.runId), options);
  stopWatch(threadKey);
  writeEdit(threadKey, null);
}

export function startQueuedRunEditSave(threadKey: string): ((succeeded: boolean) => boolean) | null {
  const watch = watches.get(threadKey);
  const edit = edits.get(threadKey);
  if (watch === undefined || edit === undefined || edit.saving) return null;
  writeEdit(threadKey, { ...edit, saving: true });
  unwatch(watch);
  let settled = false;
  return (succeeded) => {
    if (!settled) {
      settled = true;
      updateEdit(threadKey, (current) => (current.saving ? { ...current, saving: false } : current));
    }
    if (watches.get(threadKey) !== watch) return false;
    if (succeeded) {
      stopWatch(threadKey);
      writeEdit(threadKey, null);
      return true;
    }
    watchQueue(threadKey, watch);
    return watches.get(threadKey) === watch;
  };
}

const attachmentIdsInContext = (context: ComposerContext | undefined) =>
  new Set(
    context?.records.flatMap((record) => ("attachmentId" in record ? [record.attachmentId] : [])),
  );

const startedChipIds = new WeakMap<QueuedRunEdit, ReadonlySet<string>>();

export function keptQueuedEditAttachments(
  edit: QueuedRunEdit,
  draftContext: ComposerContext | undefined,
): ReadonlyArray<QueuedEditAttachment> {
  let started = startedChipIds.get(edit);
  if (started === undefined) {
    started = attachmentIdsInContext(referencedComposerContext(edit.originalText, edit.context));
    startedChipIds.set(edit, started);
  }
  const live = attachmentIdsInContext(draftContext);
  const kept = edit.existingAttachments.filter(
    (attachment) =>
      attachment.type !== "file" || !started.has(attachment.id) || live.has(attachment.id),
  );
  return kept.length === edit.existingAttachments.length ? edit.existingAttachments : kept;
}

export function resolveQueuedEditPayload<Uploaded extends { readonly id?: string }>(input: {
  readonly edit: QueuedRunEdit;
  readonly draftContext: ComposerContext | undefined;
  readonly draftAttachments: ReadonlyArray<{ readonly id: string }>;
  readonly uploaded: ReadonlyArray<Uploaded>;
}): {
  readonly attachments: ReadonlyArray<QueuedEditAttachment | Uploaded>;
  readonly context: ComposerContext | undefined;
} {
  const attachments = [...keptQueuedEditAttachments(input.edit, input.draftContext), ...input.uploaded];
  const rebound = uploadedComposerContext(
    input.draftContext,
    input.draftAttachments,
    input.uploaded,
  );
  if (rebound === undefined) return { attachments, context: undefined };
  const liveIds = new Set(
    attachments.flatMap((attachment) =>
      "id" in attachment && attachment.id ? [attachment.id] : [],
    ),
  );
  const records = rebound.records.filter(
    (record) => !("attachmentId" in record) || liveIds.has(record.attachmentId),
  );
  return {
    attachments,
    context: records.length > 0 ? { version: 1, records } : undefined,
  };
}
