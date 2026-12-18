import { ComposerEditHistory } from "./composer-edit-history";
import { useCallback, useRef, useState, useSyncExternalStore } from "react";
import { z } from "zod";
import type { PermissionMode } from "@solus/contracts/types";
import { PERMISSION_MODES } from "@solus/contracts/types";
import { caretInText, ComposerDrafts, textEdit } from "@solus-mobile/features/composer/composer-drafts";
import { expoPlatform } from "@solus-mobile/platform/expo";
import { COMPOSER_CONTEXT_MAX_RECORDS } from "@solus-mobile/lib/client/contracts/composerContext";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@solus-mobile/lib/client/contracts/chatAttachment";
import { imageMimeType } from "@solus-mobile/lib/shared/image";
import { videoMimeType } from "@solus-mobile/lib/shared/video";
import {
  collectComposerContextReferences,
  formatComposerContextReference,
  replaceComposerContextReferences,
  sanitizeComposerContextLabel,
} from "@solus-mobile/features/composer/context-references";
import { composerContextSchema, type ComposerContext } from "@solus-mobile/features/composer/composer-context";
import {
  draftModelSelectionSchema,
  type DraftModelSelection,
} from "@solus-mobile/features/conversation/lib/run-settings";
import { solus } from "../../runtime";
import { createComposerContextHistory, referencedComposerContext } from "../../lib/composerContext";
import {
  composerAttachmentFileReferenceKey,
  isComposerAttachmentFileRetained,
} from "../../lib/composerAttachmentFiles";
import {
  registerComposerAttachmentUnusedHandler,
  retainComposerAttachmentFileForPreview,
} from "../../lib/composerAttachmentPreviewRetention";
import type {
  DraftComposerAttachment,
  DraftComposerImageAttachment,
  FileBackedComposerAttachment,
} from "../../lib/composerImages";
import { isNewTaskDraftKey, newTaskDraftKey } from "./new-task-draft-key";

export { isNewTaskDraftKey, newTaskDraftKey };

export interface ComposerDraft {
  readonly text: string;
  readonly context?: ComposerContext;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly importedShareIds?: ReadonlyArray<string>;
  readonly modelSelection?: DraftModelSelection;
  readonly permissionMode?: PermissionMode;
  readonly workspaceSelection?: ComposerDraftWorkspaceSelection;
  readonly project?: ComposerDraftProject;
}

export interface ComposerDraftProject {
  readonly environmentId: string;
  readonly projectId: string;
  readonly solusProjectId?: string | null;
  readonly createdAt: string;
}

type DraftProjectTarget = Omit<ComposerDraftProject, "createdAt">;

export interface ComposerDraftContent {
  readonly text: string;
  readonly context?: ComposerContext;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly sourceShareId?: string;
}

export interface ComposerDraftWorkspaceSelection {
  readonly mode: "local" | "worktree";
  readonly branch: string | null;
  readonly worktreePath: string | null;
  readonly startFromOrigin?: boolean;
  readonly pullRequestReference?: string;
  readonly followsCurrentCheckout?: boolean;
  readonly repositories?: ReadonlyArray<string>;
}

export type ComposerDraftSettingsUpdate = Pick<
  ComposerDraft,
  "modelSelection" | "permissionMode" | "workspaceSelection" | "project"
>;

export interface ComposerDraftInsertion {
  readonly text: string;
  readonly start: number;
  readonly end: number;
}

const EMPTY_DRAFT: ComposerDraft = { text: "", attachments: [] };

const uploadReference = {
  uploadedAttachmentId: z.string().optional(),
  uploadEnvironmentId: z.string().optional(),
};

const storedAttachment = z.union([
  z
    .object({
      id: z.string(),
      previewUri: z.string(),
      type: z.literal("image"),
      name: z.string(),
      mimeType: z.string(),
      sizeBytes: z.number(),
      fileUri: z.string().min(1).optional(),
      dataUrl: z.string().min(1).optional(),
      contentDigest: z.string().optional(),
      ...uploadReference,
    })
    .refine((image) => image.fileUri !== undefined || image.dataUrl !== undefined),
  z.object({
    id: z.string(),
    type: z.literal("file"),
    name: z.string(),
    mimeType: z.string(),
    sizeBytes: z.number(),
    fileUri: z.string(),
    source: z.object({ _tag: z.literal("pasted-text") }).optional(),
    ...uploadReference,
  }),
]);

const storedDraft = z.object({
  text: z.string(),
  context: composerContextSchema.optional(),
  attachments: z.array(storedAttachment),
  importedShareIds: z.array(z.string()).optional(),
  modelSelection: draftModelSelectionSchema.optional(),
  permissionMode: z.enum(PERMISSION_MODES).optional(),
  workspaceSelection: z
    .object({
      mode: z.enum(["local", "worktree"]),
      branch: z.string().nullable(),
      worktreePath: z.string().nullable(),
      startFromOrigin: z.boolean().optional(),
      pullRequestReference: z.string().optional(),
      followsCurrentCheckout: z.boolean().optional(),
      repositories: z.array(z.string()).optional(),
    })
    .optional(),
  project: z
    .object({
      environmentId: z.string(),
      projectId: z.string(),
      solusProjectId: z.string().nullable().optional(),
      createdAt: z.string(),
    })
    .optional(),
});

function parseStoredDraft(value: unknown): ComposerDraft | null {
  const parsed = storedDraft.safeParse(value);
  if (!parsed.success) return null;
  const draft: { -readonly [Field in keyof ComposerDraft]: ComposerDraft[Field] } = {
    text: parsed.data.text,
    attachments: parsed.data.attachments,
  };
  for (const [field, fieldValue] of Object.entries(parsed.data)) {
    if (fieldValue !== undefined && field !== "text" && field !== "attachments") {
      Object.assign(draft, { [field]: fieldValue });
    }
  }
  return draft;
}

function hasNoContent(draft: ComposerDraft): boolean {
  return (
    draft.text.length === 0 &&
    draft.attachments.length === 0 &&
    draft.modelSelection === undefined &&
    draft.permissionMode === undefined &&
    draft.workspaceSelection === undefined
  );
}

function isStoredDraftEmpty(draft: ComposerDraft): boolean {
  return hasNoContent(draft) && draft.project === undefined && (draft.importedShareIds?.length ?? 0) === 0;
}

export const composerDrafts = new ComposerDrafts<ComposerDraft>({
  storage: () => expoPlatform.storage,
  scope: () => solus.sessionCache.scope(),
  empty: EMPTY_DRAFT,
  isEmpty: isStoredDraftEmpty,
  parse: parseStoredDraft,
});

export function getComposerDraftSnapshot(draftKey: string): ComposerDraft {
  return composerDrafts.draft(draftKey);
}

export function flushComposerDrafts(): void {
  composerDrafts.flush();
}

const draftOperations = new Map<string, Set<AbortController>>();

export function hasComposerDraftOperations(draftKey: string): boolean {
  return draftOperations.has(draftKey);
}

export function startComposerDraftOperation(draftKey: string): {
  readonly signal: AbortSignal;
  readonly finish: () => void;
} {
  const controller = new AbortController();
  const operations = draftOperations.get(draftKey) ?? new Set();
  operations.add(controller);
  draftOperations.set(draftKey, operations);
  return {
    signal: controller.signal,
    finish: () => {
      operations.delete(controller);
      if (operations.size === 0 && draftOperations.get(draftKey) === operations) {
        draftOperations.delete(draftKey);
      }
    },
  };
}

export function abortComposerDraftOperations(draftKey: string): void {
  const operations = draftOperations.get(draftKey);
  if (!operations) return;
  draftOperations.delete(draftKey);
  for (const controller of operations) controller.abort();
}

export function abortComposerDraftOperationsWhere(matches: (draftKey: string) => boolean): void {
  for (const draftKey of [...draftOperations.keys()]) if (matches(draftKey)) abortComposerDraftOperations(draftKey);
}

export function followComposerDraftScope(): void {
  abortComposerDraftOperationsWhere(() => true);
  for (const key of histories.keys()) forgetEdits(key);
  composerDrafts.followScope();
}

export function setComposerContextImporting(draftKey: string, importing: boolean): void {
  composerDrafts.setImporting(draftKey, importing);
}

export function isComposerContextImporting(draftKey: string): boolean {
  return composerDrafts.isImporting(draftKey);
}

export function waitForComposerContext(draftKey: string): Promise<void> | undefined {
  if (!composerDrafts.isImporting(draftKey)) return;
  return new Promise((resolve) => {
    const unsubscribe = composerDrafts.subscribeImporting(draftKey, () => {
      if (composerDrafts.isImporting(draftKey)) return;
      unsubscribe();
      resolve();
    });
  });
}

export function rememberComposerDraftSelection(
  draftKey: string,
  text: string,
  selection: { start: number; end: number },
): void {
  composerDrafts.setCaret(draftKey, { text, start: selection.start, end: selection.end });
}

function readComposerDraftSelection(draftKey: string, text: string) {
  const caret = composerDrafts.caret(draftKey);
  return caret?.text === text ? { start: caret.start, end: caret.end } : null;
}

export function captureComposerDraftInsertion(
  draftKey: string,
  selection?: { start: number; end: number },
): ComposerDraftInsertion {
  const { text } = getComposerDraftSnapshot(draftKey);
  return {
    text,
    ...(selection ?? readComposerDraftSelection(draftKey, text) ?? { start: text.length, end: text.length }),
  };
}

function mapCapturedRange(captured: ComposerDraftInsertion, text: string) {
  if (captured.text === text) return captured;
  if (captured.start !== captured.end) return null;
  const edit = textEdit(captured.text, text);
  if (captured.start <= edit.start) return captured;
  if (captured.start < edit.previousEnd) return null;
  const caret = captured.start + edit.end - edit.previousEnd;
  return { start: caret, end: caret };
}

function caretAfterInsertion(
  draftKey: string,
  previousText: string,
  range: { start: number; end: number },
  inserted: number,
) {
  const caret = readComposerDraftSelection(draftKey, previousText);
  if (caret && caret.start > range.end) {
    const delta = range.start + inserted - range.end;
    return { start: caret.start + delta, end: caret.end + delta };
  }
  return { start: range.start + inserted, end: range.start + inserted };
}

function contextInsertionRange(draftKey: string, draft: ComposerDraft, target?: ComposerDraftInsertion) {
  const captured = target ?? composerDrafts.caret(draftKey);
  const selection = captured ? mapCapturedRange(captured, draft.text) : null;
  const start = Math.max(0, Math.min(selection?.start ?? draft.text.length, draft.text.length));
  return { start, end: Math.max(start, Math.min(selection?.end ?? start, draft.text.length)) };
}

function draftWithoutInsertionSelection(draftKey: string, draft: ComposerDraft, target?: ComposerDraftInsertion) {
  const { start, end } = contextInsertionRange(draftKey, draft, target);
  const text = `${draft.text.slice(0, start)} ${draft.text.slice(end)}`;
  return withReferencedContextFiles(draft, text, referencedComposerContext(text, draft.context));
}

export function countComposerDraftAttachmentsAfterSelection(draftKey: string, target: ComposerDraftInsertion): number {
  return getComposerDraftAfterSelection(draftKey, target).attachments.length;
}

export function getComposerDraftAfterSelection(draftKey: string, target: ComposerDraftInsertion): ComposerDraft {
  return draftWithoutInsertionSelection(draftKey, getComposerDraftSnapshot(draftKey), target);
}

function withReferencedContextFiles(
  draft: ComposerDraft,
  text: string,
  context: ComposerContext | undefined,
): ComposerDraft {
  if (context === draft.context) return { ...draft, text };
  const retainedIds = new Set(
    context?.records.flatMap((record) => ("attachmentId" in record ? [record.attachmentId] : [])),
  );
  const previousIds = new Set(
    draft.context?.records.flatMap((record) => ("attachmentId" in record ? [record.attachmentId] : [])),
  );
  const attachments = draft.attachments.filter(
    (attachment) =>
      attachment.type === "image" || !previousIds.has(attachment.id) || retainedIds.has(attachment.id),
  );
  return withContext(
    { ...draft, text, attachments: attachments.length === draft.attachments.length ? draft.attachments : attachments },
    context,
  );
}

const histories = new Map<string, {
  host?: string;
  unsubscribe: () => void;
  edits: ComposerEditHistory;
  context: ReturnType<typeof createComposerDraftContextHistory>;
}>();

function forgetEdits(key: string) {
  histories.get(key)?.unsubscribe();
  histories.get(key)?.context.dispose();
  histories.delete(key);
}

export function composerEditHistory(key: string, host: string | undefined) {
  const text = getComposerDraftSnapshot(key).text;
  let saved = histories.get(key);
  if (!saved || saved.host !== host || saved.edits.text !== text) {
    forgetEdits(key);
    const edits = new ComposerEditHistory(text);
    const unsubscribe = composerDrafts.subscribe(key, "text", () => {
      if (edits.text !== composerDrafts.field(key, "text")) forgetEdits(key);
    });
    saved = { host, edits, unsubscribe, context: createComposerDraftContextHistory() };
  }
  histories.delete(key);
  histories.set(key, saved);
  if (histories.size > 20) forgetEdits(histories.keys().next().value!);
  return saved;
}

export function createComposerDraftContextHistory() {
  const restoreContext = createComposerContextHistory();
  const files = new Map<string, { attachment: FileBackedComposerAttachment; release: () => void }>();
  let seen = false;
  return {
    restore(text: string, draft: ComposerDraft) {
      if (!seen && draft.context === undefined && draft.attachments.length === 0) {
        return { context: undefined, attachments: [] };
      }
      seen = true;
      for (const attachment of draft.attachments) {
        if (attachment.type !== "file") continue;
        const previous = files.get(attachment.id);
        files.delete(attachment.id);
        if (previous?.attachment.fileUri === attachment.fileUri) {
          previous.attachment = attachment;
          files.set(attachment.id, previous);
        } else {
          previous?.release();
          files.set(attachment.id, { attachment, release: retainComposerAttachmentFileForPreview(attachment) });
        }
      }
      const limit = Math.max(COMPOSER_CONTEXT_MAX_RECORDS, draft.attachments.length);
      while (files.size > limit) {
        const oldest = files.keys().next().value!;
        files.get(oldest)!.release();
        files.delete(oldest);
      }
      const context = restoreContext(text, draft.context);
      const liveIds = new Set(draft.attachments.map((attachment) => attachment.id));
      const attachments = (context?.records ?? []).flatMap((record) => {
        if (record.kind !== "file" || !("attachmentId" in record) || liveIds.has(record.attachmentId)) return [];
        const saved = files.get(record.attachmentId)?.attachment;
        liveIds.add(record.attachmentId);
        return saved ? [{ ...saved, uploadedAttachmentId: undefined, uploadEnvironmentId: undefined }] : [];
      });
      return { context, attachments };
    },
    findAttachment(environmentId: string, id: string) {
      return (
        files.get(id)?.attachment ??
        Array.from(files.values()).find(
          ({ attachment }) =>
            attachment.uploadEnvironmentId === environmentId && attachment.uploadedAttachmentId === id,
        )?.attachment
      );
    },
    dispose() {
      for (const file of files.values()) file.release();
      files.clear();
    },
  };
}

function withContext(draft: ComposerDraft, context: ComposerContext | undefined): ComposerDraft {
  if (draft.context === context) return draft;
  const { context: _previous, ...rest } = draft;
  return context === undefined ? rest : { ...rest, context };
}

export function setComposerDraftContext(draftKey: string, context: ComposerContext | undefined): void {
  composerDrafts.update(draftKey, (draft) => withContext(draft, context));
}

export function insertComposerDraftContext(
  draftKey: string,
  content: {
    text: string;
    context: ComposerContext;
    attachments?: ReadonlyArray<DraftComposerAttachment>;
  },
  target?: ComposerDraftInsertion,
): boolean {
  const draft = getComposerDraftSnapshot(draftKey);
  const attachments = content.attachments ?? [];
  const retained = draftWithoutInsertionSelection(draftKey, draft, target);
  const nextDraft =
    attachments.length > 0 && retained.attachments.length + attachments.length > PROVIDER_SEND_TURN_MAX_ATTACHMENTS
      ? null
      : draftWithInsertedContext(draftKey, { ...draft, attachments: [...draft.attachments, ...attachments] }, content, target);
  if (!nextDraft) {
    scheduleUnusedComposerAttachmentCleanup(attachments);
    return false;
  }
  composerDrafts.replace(draftKey, nextDraft);
  scheduleUnusedComposerAttachmentCleanup(
    draft.attachments.filter((attachment) => !nextDraft.attachments.includes(attachment)),
  );
  return true;
}

function draftWithInsertedContext(
  draftKey: string,
  draft: ComposerDraft,
  content: { text: string; context: ComposerContext },
  target?: ComposerDraftInsertion,
  maxContextRecords = COMPOSER_CONTEXT_MAX_RECORDS,
): ComposerDraft | null {
  const { start, end } = contextInsertionRange(draftKey, draft, target);
  const before = draft.text.slice(0, start);
  const after = draft.text.slice(end);
  const insertion = `${before.length > 0 && !/\s$/.test(before) && !/^\s/.test(content.text) ? " " : ""}${content.text}${!/\s$/.test(content.text) && (after.length === 0 || !/^\s/.test(after)) ? " " : ""}`;
  const text = before + insertion + after;
  const records = new Map(draft.context?.records.map((record) => [record.contextId, record]));
  for (const record of content.context.records) records.set(record.contextId, record);
  const context = referencedComposerContext(text, { version: 1, records: [...records.values()] });
  if ((context?.records.length ?? 0) > maxContextRecords) return null;
  rememberComposerDraftSelection(draftKey, text, caretAfterInsertion(draftKey, draft.text, { start, end }, insertion.length));
  return withReferencedContextFiles(draft, text, context);
}

function attachmentContextRecord(attachment: DraftComposerAttachment, contextId = attachment.id) {
  const common = {
    version: 1 as const,
    contextId,
    label: sanitizeComposerContextLabel(attachment.name, attachment.type),
    attachmentId: attachment.id,
    name: attachment.name,
    mimeType: attachment.mimeType,
    sizeBytes: attachment.sizeBytes,
  };
  return attachment.type === "image" || imageMimeType(attachment) !== null
    ? { ...common, kind: "image" as const }
    : { ...common, kind: "file" as const };
}

function restoreMissingComposerFileReferences(
  draft: ComposerDraft,
  attachments: ReadonlyArray<DraftComposerAttachment>,
): ComposerDraft {
  if (attachments.length === 0) return draft;
  const records = [...(draft.context?.records ?? [])];
  const usedIds = new Set<string>(records.map((record) => record.contextId));
  const referenced = new Set(
    collectComposerContextReferences(draft.text).map((reference) => `${reference.kind}:${reference.contextId}`),
  );
  let text = draft.text;
  let changed = false;
  for (const attachment of attachments) {
    if (attachment.type === "image" || imageMimeType(attachment) !== null || videoMimeType(attachment) !== null) continue;
    let record = records.find(
      (candidate) => candidate.kind === "file" && "attachmentId" in candidate && candidate.attachmentId === attachment.id,
    );
    if (!record) {
      const baseId = attachment.id.replace(/[^a-z0-9_-]/gi, "_").slice(0, 110) || "file";
      let contextId = baseId;
      for (let suffix = 2; usedIds.has(contextId); suffix += 1) contextId = `${baseId}_${suffix}`;
      usedIds.add(contextId);
      record = attachmentContextRecord(attachment, contextId);
      records.push(record);
      changed = true;
    }
    const key = `${record.kind}:${record.contextId}`;
    if (referenced.has(key)) continue;
    text += `${text.length > 0 && !/\s$/.test(text) ? " " : ""}${formatComposerContextReference(record)} `;
    referenced.add(key);
    changed = true;
  }
  return changed ? { ...draft, text, context: { version: 1, records } } : draft;
}

export function setComposerDraftText(draftKey: string, value: string): void {
  const existing = getComposerDraftSnapshot(draftKey);
  if (existing.text === value) return;
  const draft = withReferencedContextFiles(existing, value, referencedComposerContext(value, existing.context));
  composerDrafts.replace(draftKey, draft);
  if (draft.attachments !== existing.attachments) {
    scheduleUnusedComposerAttachmentCleanup(
      existing.attachments.filter((attachment) => !draft.attachments.includes(attachment)),
    );
  }
}

export function insertComposerDraftText(draftKey: string, value: string, target: ComposerDraftInsertion): void {
  const draft = getComposerDraftSnapshot(draftKey);
  const { start, end } = contextInsertionRange(draftKey, draft, target);
  const text = draft.text.slice(0, start) + value + draft.text.slice(end);
  const caret = caretAfterInsertion(draftKey, draft.text, { start, end }, value.length);
  setComposerDraftText(draftKey, text);
  rememberComposerDraftSelection(draftKey, text, caret);
}

function isSameAttachment(a: DraftComposerAttachment, b: DraftComposerAttachment): boolean {
  if (a.mimeType !== b.mimeType || a.sizeBytes !== b.sizeBytes || a.name !== b.name) return false;
  if (a.type !== "image" || b.type !== "image") return true;
  if (a.contentDigest !== undefined && b.contentDigest !== undefined) return a.contentDigest === b.contentDigest;
  return a.dataUrl === b.dataUrl && a.fileUri === b.fileUri;
}

export function appendComposerDraftAttachments(
  draftKey: string,
  incoming: ReadonlyArray<DraftComposerAttachment>,
  options?: {
    readonly restore?: boolean;
    readonly appendReference?: boolean;
    readonly insertion?: ComposerDraftInsertion;
    readonly maxAttachments?: number;
  },
): number {
  if (incoming.length === 0) return 0;
  const existing = getComposerDraftSnapshot(draftKey);
  const retained = options?.appendReference
    ? draftWithoutInsertionSelection(draftKey, existing, options.insertion)
    : existing;
  const seen = [...retained.attachments];
  const attachments = options?.restore
    ? incoming
    : incoming.filter((attachment) => {
        if (seen.some((other) => isSameAttachment(other, attachment))) return false;
        seen.push(attachment);
        return true;
      });
  const duplicates = incoming.filter((attachment) => !attachments.includes(attachment));
  const remaining = options?.restore
    ? attachments.length
    : Math.max(
        0,
        Math.min(PROVIDER_SEND_TURN_MAX_ATTACHMENTS, options?.maxAttachments ?? PROVIDER_SEND_TURN_MAX_ATTACHMENTS) -
          retained.attachments.length,
      );
  const contextCapacity =
    options?.appendReference && !options.restore
      ? Math.max(0, COMPOSER_CONTEXT_MAX_RECORDS - (retained.context?.records.length ?? 0))
      : attachments.length;
  const accepted = attachments.slice(0, Math.min(remaining, contextCapacity));
  let rejected: ReadonlyArray<DraftComposerAttachment> = attachments.slice(accepted.length);
  let removed: ReadonlyArray<DraftComposerAttachment> = [];
  if (accepted.length > 0) {
    let draft: ComposerDraft | null = { ...existing, attachments: [...existing.attachments, ...accepted] };
    if (options?.appendReference) {
      const records = accepted.map((attachment) => attachmentContextRecord(attachment));
      draft = draftWithInsertedContext(
        draftKey,
        draft,
        { text: records.map(formatComposerContextReference).join(" "), context: { version: 1, records } },
        options.insertion,
        options.restore ? Infinity : COMPOSER_CONTEXT_MAX_RECORDS,
      );
      if (draft) removed = existing.attachments.filter((attachment) => !draft!.attachments.includes(attachment));
    }
    if (draft) composerDrafts.replace(draftKey, draft);
    else rejected = attachments;
  }
  scheduleUnusedComposerAttachmentCleanup([...rejected, ...removed, ...duplicates]);
  return rejected.length;
}

function withoutAttachmentReferences(draft: ComposerDraft, dropped: (attachmentId: string) => boolean) {
  const droppedContextIds = new Set(
    draft.context?.records
      .filter((record) => "attachmentId" in record && dropped(record.attachmentId))
      .map((record) => record.contextId),
  );
  if (droppedContextIds.size === 0) return { text: draft.text, context: draft.context };
  const text = replaceComposerContextReferences(draft.text, (ref) =>
    droppedContextIds.has(ref.contextId) ? "" : ref.source,
  );
  return { text, context: referencedComposerContext(text, draft.context) };
}

export function replaceComposerDraftAttachments(
  draftKey: string,
  attachments: ReadonlyArray<DraftComposerAttachment>,
): void {
  const existing = getComposerDraftSnapshot(draftKey);
  const retainedIds = new Set(attachments.map((attachment) => attachment.id));
  const { text, context } = withoutAttachmentReferences(existing, (id) => !retainedIds.has(id));
  composerDrafts.replace(draftKey, withContext({ ...existing, text, attachments }, context));
  scheduleUnusedComposerAttachmentCleanup(existing.attachments.filter((attachment) => !retainedIds.has(attachment.id)));
}

export function replaceComposerDraftImage(
  draftKey: string,
  original: DraftComposerAttachment,
  replacement: DraftComposerImageAttachment,
): boolean {
  const draft = getComposerDraftSnapshot(draftKey);
  if (!draft.attachments.includes(original)) return false;
  const changed = new Map<string, ReturnType<typeof attachmentContextRecord>>();
  const records = draft.context?.records.map((record) => {
    if (!("attachmentId" in record) || record.attachmentId !== original.id) return record;
    const next = attachmentContextRecord(replacement, record.contextId);
    changed.set(record.contextId, next);
    return next;
  });
  const text =
    changed.size === 0
      ? draft.text
      : replaceComposerContextReferences(draft.text, (ref) => {
          const record = changed.get(ref.contextId);
          return record ? formatComposerContextReference(record) : ref.source;
        });
  composerDrafts.replace(draftKey, {
    ...draft,
    text,
    ...(records && draft.context ? { context: { ...draft.context, records } } : {}),
    attachments: draft.attachments.map((attachment) => (attachment === original ? replacement : attachment)),
  });
  scheduleUnusedComposerAttachmentCleanup([original]);
  return true;
}

export function removeComposerDraftAttachment(draftKey: string, attachmentId: string): void {
  const existing = getComposerDraftSnapshot(draftKey);
  const removed = existing.attachments.filter((attachment) => attachment.id === attachmentId);
  const { text, context } = withoutAttachmentReferences(existing, (id) => id === attachmentId);
  composerDrafts.replace(
    draftKey,
    withContext({ ...existing, text, attachments: existing.attachments.filter((attachment) => attachment.id !== attachmentId) }, context),
  );
  scheduleUnusedComposerAttachmentCleanup(removed);
}

export function updateComposerDraftSettings(draftKey: string, settings: Partial<ComposerDraftSettingsUpdate>): void {
  composerDrafts.update(draftKey, (draft) => {
    const next: { -readonly [Field in keyof ComposerDraft]?: ComposerDraft[Field] } = { ...draft };
    for (const [field, value] of Object.entries(settings)) {
      if (value === undefined) delete next[field as keyof ComposerDraft];
      else Object.assign(next, { [field]: value });
    }
    return { ...next, text: draft.text, attachments: draft.attachments };
  });
}

export function clearComposerDraftContent(
  draftKey: string,
  options?: {
    readonly clearModelSelection?: boolean;
    readonly clearWorkspaceSelection?: boolean;
    readonly deferAttachmentCleanup?: boolean;
  },
): void {
  const existing = getComposerDraftSnapshot(draftKey);
  forgetEdits(draftKey);
  composerDrafts.markReset(draftKey);
  if (composerDrafts.has(draftKey)) {
    const {
      importedShareIds: _importedShareIds,
      context: _context,
      modelSelection,
      workspaceSelection,
      project: _project,
      ...retained
    } = existing;
    composerDrafts.replace(draftKey, {
      ...retained,
      ...(options?.clearModelSelection || modelSelection === undefined ? {} : { modelSelection }),
      ...(options?.clearWorkspaceSelection || workspaceSelection === undefined ? {} : { workspaceSelection }),
      text: "",
      attachments: [],
    });
  }
  if (!options?.deferAttachmentCleanup) scheduleUnusedComposerAttachmentCleanup(existing.attachments);
}

export function clearComposerDraft(draftKey: string, options?: { readonly deferAttachmentCleanup?: boolean }): void {
  abortComposerDraftOperations(draftKey);
  forgetEdits(draftKey);
  composerDrafts.markReset(draftKey);
  const previous = getComposerDraftSnapshot(draftKey).attachments;
  composerDrafts.remove(draftKey);
  if (!options?.deferAttachmentCleanup) scheduleUnusedComposerAttachmentCleanup(previous);
}

export function mergeComposerDraftText(existing: string, incoming: string): string {
  if (incoming.length === 0) return existing;
  if (existing.length === 0) return incoming;
  if (existing === incoming || existing.endsWith(`\n\n${incoming}`)) return existing;
  return `${existing}\n\n${incoming}`;
}

function mergeReferencedComposerContext(
  text: string,
  first?: ComposerContext,
  second?: ComposerContext,
) {
  const records = new Map((first?.records ?? []).map((record) => [record.contextId, record]));
  for (const record of second?.records ?? []) records.set(record.contextId, record);
  if (records.size === 0) return undefined;
  return referencedComposerContext(text, { version: 1, records: [...records.values()] });
}

export function mergeComposerDraftContent(
  draftKey: string,
  content: ComposerDraftContent,
): { readonly skippedAttachmentCount: number } {
  const existing = getComposerDraftSnapshot(draftKey);
  if (content.sourceShareId && existing.importedShareIds?.includes(content.sourceShareId)) {
    return { skippedAttachmentCount: 0 };
  }
  const attachmentIds = new Set(existing.attachments.map((attachment) => attachment.id));
  const incomingAttachments = content.attachments.filter((attachment) => {
    if (attachmentIds.has(attachment.id)) return false;
    attachmentIds.add(attachment.id);
    return true;
  });
  const attachments = [...existing.attachments, ...incomingAttachments].slice(0, PROVIDER_SEND_TURN_MAX_ATTACHMENTS);
  const kept = new Set(attachments.map((attachment) => attachment.id));
  const skippedAttachmentCount = incomingAttachments.filter((attachment) => !kept.has(attachment.id)).length;
  const text = mergeComposerDraftText(existing.text, content.text);
  const context = mergeReferencedComposerContext(text, existing.context, content.context);
  const importedShareIds = content.sourceShareId
    ? [...(existing.importedShareIds ?? []), content.sourceShareId]
    : existing.importedShareIds;
  if (
    text === existing.text &&
    attachments.length === existing.attachments.length &&
    content.context === undefined &&
    importedShareIds === existing.importedShareIds
  ) {
    return { skippedAttachmentCount };
  }
  composerDrafts.replace(
    draftKey,
    restoreMissingComposerFileReferences(
      withContext({ ...existing, text, attachments, ...(importedShareIds ? { importedShareIds } : {}) }, context),
      content.sourceShareId ? attachments.slice(existing.attachments.length) : [],
    ),
  );
  composerDrafts.flush();
  return { skippedAttachmentCount };
}

export function sameComposerDraftState(a: ComposerDraft, b: ComposerDraft): boolean {
  return (
    a.text === b.text &&
    a.attachments === b.attachments &&
    a.context === b.context &&
    a.importedShareIds === b.importedShareIds &&
    a.modelSelection === b.modelSelection &&
    a.permissionMode === b.permissionMode &&
    a.workspaceSelection === b.workspaceSelection
  );
}

export function undoComposerDraftMerge(draftKey: string, snapshot: ComposerDraft, merged: ComposerDraft): void {
  const existing = getComposerDraftSnapshot(draftKey);
  if (sameComposerDraftState(existing, merged)) {
    composerDrafts.replace(draftKey, snapshot);
    composerDrafts.flush();
    return;
  }
  const insertedText = merged.text.startsWith(snapshot.text) ? merged.text.slice(snapshot.text.length) : "";
  const snapshotAttachmentIds = new Set(snapshot.attachments.map((attachment) => attachment.id));
  const insertedAttachmentIds = new Set(
    merged.attachments.filter((attachment) => !snapshotAttachmentIds.has(attachment.id)).map((attachment) => attachment.id),
  );
  const undoSetting = <Field extends "modelSelection" | "permissionMode" | "workspaceSelection">(
    field: Field,
  ): ComposerDraft[Field] => (existing[field] === merged[field] ? snapshot[field] : existing[field]);
  const text =
    insertedText.length > 0 && existing.text.startsWith(merged.text)
      ? snapshot.text + existing.text.slice(merged.text.length)
      : insertedText.length > 0 && existing.text.endsWith(insertedText)
        ? existing.text.slice(0, existing.text.length - insertedText.length)
        : existing.text;
  const { modelSelection: _m, permissionMode: _p, workspaceSelection: _w, ...rest } = existing;
  const settings = {
    modelSelection: undoSetting("modelSelection"),
    permissionMode: undoSetting("permissionMode"),
    workspaceSelection: undoSetting("workspaceSelection"),
  };
  const next = withContext(
    {
      ...rest,
      text,
      attachments: existing.attachments.filter((attachment) => !insertedAttachmentIds.has(attachment.id)),
    },
    referencedComposerContext(text, existing.context),
  );
  composerDrafts.replace(draftKey, next);
  updateComposerDraftSettings(draftKey, settings);
  composerDrafts.flush();
}

function newDraftId(): string {
  return `${Date.now().toString(36)}-${Math.random().toString(36).slice(2, 10)}`;
}

export function createNewTaskDraft(project: DraftProjectTarget): string {
  const draftKey = newTaskDraftKey(newDraftId());
  composerDrafts.replace(draftKey, { ...EMPTY_DRAFT, project: { ...project, createdAt: new Date().toISOString() } });
  return draftKey;
}

export function retargetNewTaskDraft(
  draftKey: string,
  project: DraftProjectTarget,
  options?: { readonly keepPullRequestWorkspace?: boolean },
): void {
  composerDrafts.update(draftKey, (existing) => {
    const stamp = existing.project;
    if (stamp && stamp.environmentId === project.environmentId && stamp.projectId === project.projectId) {
      if (stamp.solusProjectId === project.solusProjectId) return existing;
      return { ...existing, project: { ...project, createdAt: stamp.createdAt } };
    }
    const { workspaceSelection, ...retained } = existing;
    const keptWorkspaceSelection =
      options?.keepPullRequestWorkspace && workspaceSelection?.pullRequestReference !== undefined
        ? { ...workspaceSelection, worktreePath: null }
        : undefined;
    const attachments = retained.attachments.map((attachment) => {
      if (attachment.uploadEnvironmentId === undefined || attachment.uploadEnvironmentId === project.environmentId) {
        return attachment;
      }
      const { uploadedAttachmentId: _id, uploadEnvironmentId: _environmentId, ...rest } = attachment;
      return rest;
    });
    return {
      ...retained,
      ...(keptWorkspaceSelection ? { workspaceSelection: keptWorkspaceSelection } : {}),
      attachments,
      project: { ...project, createdAt: stamp?.createdAt ?? new Date().toISOString() },
    };
  });
}

export function retargetSavedNewTaskDraft(draftKey: string, project: DraftProjectTarget, signal?: AbortSignal): boolean {
  if (signal?.aborted || !composerDrafts.has(draftKey)) return false;
  retargetNewTaskDraft(draftKey, project);
  return true;
}

export function clearComposerDraftsEnvironment(environmentId: string): void {
  const prefix = `${environmentId}:`;
  const removed: ComposerDraft[] = [];
  for (const [key, saved] of histories) if (saved.host === environmentId || key.startsWith(prefix)) forgetEdits(key);
  for (const draftKey of [...composerDrafts.keys()]) {
    const draft = composerDrafts.draft(draftKey);
    if (!draftKey.startsWith(prefix) && draft.project?.environmentId !== environmentId) continue;
    abortComposerDraftOperations(draftKey);
    removed.push(draft);
    composerDrafts.remove(draftKey);
  }
  abortComposerDraftOperationsWhere((draftKey) => draftKey.startsWith(prefix));
  composerDrafts.flush();
  void releaseUnusedComposerAttachmentFiles(removed.flatMap((draft) => draft.attachments));
}

export function findLocalComposerClipboardAttachment(
  environmentId: string,
  id: string,
): DraftComposerAttachment | undefined {
  for (const key of composerDrafts.keys()) {
    const draft = composerDrafts.draft(key);
    const owner = draft.project?.environmentId ?? (key.startsWith(`${environmentId}:`) ? environmentId : null);
    if (owner !== environmentId) continue;
    const attachment = draft.attachments.find((entry) => entry.id === id);
    if (attachment) return attachment;
  }
  return undefined;
}

function draftAttachments(): ReadonlyArray<DraftComposerAttachment> {
  return composerDrafts.keys().flatMap((key) => composerDrafts.draft(key).attachments);
}

function isComposerAttachmentFileReferenced(fileUri: string): boolean {
  if (isComposerAttachmentFileRetained(fileUri)) return true;
  const referenceKey = composerAttachmentFileReferenceKey(fileUri);
  return draftAttachments().some(
    (attachment) =>
      attachment.fileUri !== undefined && composerAttachmentFileReferenceKey(attachment.fileUri) === referenceKey,
  );
}

export async function releaseUnusedComposerAttachmentFiles(
  attachments: ReadonlyArray<DraftComposerAttachment>,
): Promise<void> {
  const candidates = new Set(attachments.flatMap((attachment) => (attachment.fileUri !== undefined ? [attachment.fileUri] : [])));
  if (candidates.size === 0) return;
  composerDrafts.flush();
  if ([...candidates].every(isComposerAttachmentFileReferenced)) return;

  let incomingShareFileUris: ReadonlySet<string>;
  try {
    const { loadIncomingShareDrafts } = await import("../sharing/incoming-share-storage");
    const incomingShares = await loadIncomingShareDrafts({ strict: true });
    incomingShareFileUris = new Set(
      incomingShares.flatMap((share) =>
        share.attachments.flatMap((attachment) =>
          attachment.fileUri !== undefined ? [composerAttachmentFileReferenceKey(attachment.fileUri)] : [],
        ),
      ),
    );
  } catch (error) {
    console.warn("[composer-attachments] could not verify incoming share ownership", error);
    return;
  }

  const { removePersistedComposerAttachmentFile } = await import("../../lib/composerImages");
  for (const fileUri of candidates) {
    if (
      isComposerAttachmentFileReferenced(fileUri) ||
      incomingShareFileUris.has(composerAttachmentFileReferenceKey(fileUri))
    ) {
      continue;
    }
    await removePersistedComposerAttachmentFile(fileUri);
  }

}

export function scheduleUnusedComposerAttachmentCleanup(attachments: ReadonlyArray<DraftComposerAttachment>): void {
  if (!attachments.some((attachment) => attachment.fileUri !== undefined)) return;
  void releaseUnusedComposerAttachmentFiles(attachments).catch((error) => {
    console.warn("[composer-attachments] could not remove unused files", error);
  });
}

registerComposerAttachmentUnusedHandler((attachment) => {
  scheduleUnusedComposerAttachmentCleanup([attachment]);
});

const noSubscription = () => () => {};

export function useComposerDraftField<Field extends keyof ComposerDraft>(
  draftKey: string | null | undefined,
  field: Field,
): ComposerDraft[Field] {
  const subscribe = useCallback(
    (listener: () => void) => (draftKey ? composerDrafts.subscribe(draftKey, field, listener) : () => {}),
    [draftKey, field],
  );
  const read = () => (draftKey ? composerDrafts.field(draftKey, field) : EMPTY_DRAFT[field]);
  return useSyncExternalStore(draftKey ? subscribe : noSubscription, read, read);
}

export function useComposerDraft(draftKey: string | null | undefined): ComposerDraft {
  const subscribe = useCallback(
    (listener: () => void) => (draftKey ? composerDrafts.subscribe(draftKey, null, listener) : () => {}),
    [draftKey],
  );
  const read = () => (draftKey ? composerDrafts.draft(draftKey) : EMPTY_DRAFT);
  return useSyncExternalStore(subscribe, read, read);
}

export function useComposerDraftText<Answer extends string | number | boolean | null>(
  draftKey: string | null | undefined,
  select: (text: string) => Answer,
): Answer {
  const subscribe = useCallback(
    (listener: () => void) => (draftKey ? composerDrafts.subscribe(draftKey, "text", listener) : () => {}),
    [draftKey],
  );
  const read = () => select(draftKey ? composerDrafts.field(draftKey, "text") : "");
  return useSyncExternalStore(subscribe, read, read);
}

export function readComposerDraftCaret(draftKey: string): { start: number; end: number } {
  const { text } = composerDrafts.draft(draftKey);
  return readComposerDraftSelection(draftKey, text) ?? { start: text.length, end: text.length };
}

export function useComposerDraftCaret<Answer>(
  draftKey: string | null | undefined,
  select: (text: string, caret: { start: number; end: number }) => Answer,
): Answer {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!draftKey) return () => {};
      const stopText = composerDrafts.subscribe(draftKey, "text", listener);
      const stopCaret = composerDrafts.subscribeCaret(draftKey, listener);
      return () => {
        stopText();
        stopCaret();
      };
    },
    [draftKey],
  );
  const read = () =>
    draftKey ? select(composerDrafts.field(draftKey, "text"), readComposerDraftCaret(draftKey)) : select("", { start: 0, end: 0 });
  return useSyncExternalStore(subscribe, read, read);
}

export function useComposerDraftSettings(draftKey: string | null | undefined) {
  return {
    modelSelection: useComposerDraftField(draftKey, "modelSelection"),
    permissionMode: useComposerDraftField(draftKey, "permissionMode"),
  };
}

export function useComposerDraftProject(draftKey: string | undefined) {
  return useComposerDraftField(draftKey, "project");
}

export function useComposerContextImporting(draftKey: string | null | undefined): boolean {
  const subscribe = useCallback(
    (listener: () => void) => (draftKey ? composerDrafts.subscribeImporting(draftKey, listener) : () => {}),
    [draftKey],
  );
  const read = () => (draftKey ? composerDrafts.isImporting(draftKey) : false);
  return useSyncExternalStore(subscribe, read, read);
}

export function useComposerDraftSelection(
  draftKey: string | null,
  text: string,
): { start: number; end: number } | null {
  const subscribe = useCallback(
    (listener: () => void) => (draftKey ? composerDrafts.subscribeCaret(draftKey, listener) : () => {}),
    [draftKey],
  );
  const read = () => (draftKey ? composerDrafts.caret(draftKey) : null);
  const caret = useSyncExternalStore(subscribe, read, read);
  return caret ? caretInText(caret, text) : null;
}

export function useComposerDraftResetGeneration(draftKey: string | null): () => number {
  const subscribe = useCallback(
    (listener: () => void) => (draftKey ? composerDrafts.subscribeReset(draftKey, listener) : () => {}),
    [draftKey],
  );
  const read = () => (draftKey ? composerDrafts.resetGeneration(draftKey) : 0);
  useSyncExternalStore(subscribe, read, read);
  const [selected, setSelected] = useState({ draftKey, generation: 0 });
  if (selected.draftKey !== draftKey) {
    setSelected({ draftKey, generation: composerDrafts.nextResetGeneration() });
  }
  return () => Math.max(selected.generation, read());
}

interface FilteredDraftKeys {
  readonly keys: readonly string[];
  readonly matches: (draftKey: string) => boolean;
  readonly matching: readonly string[];
}

export function useComposerDraftKeys(matches: (draftKey: string) => boolean): readonly string[] {
  const read = () => composerDrafts.keys();
  const keys = useSyncExternalStore(composerDrafts.keysChanged.subscribe, read, read);
  const [filtered, setFiltered] = useState<FilteredDraftKeys>({ keys: [], matches, matching: [] });
  if (filtered.keys !== keys || filtered.matches !== matches) {
    const matching = keys.filter(matches);
    const same = matching.length === filtered.matching.length && matching.every((key, index) => key === filtered.matching[index]);
    setFiltered({ keys, matches, matching: same ? filtered.matching : matching });
    return same ? filtered.matching : matching;
  }
  return filtered.matching;
}

interface MatchingDrafts {
  readonly drafts: readonly ComposerDraft[];
  readonly byKey: Readonly<Record<string, ComposerDraft>>;
}

const NO_MATCHING_DRAFTS: MatchingDrafts = { drafts: [], byKey: {} };

export function useComposerDraftsMatching(
  matches: (draftKey: string) => boolean,
): Readonly<Record<string, ComposerDraft>> {
  const keys = useComposerDraftKeys(matches);
  const held = useRef(NO_MATCHING_DRAFTS);
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = keys.map((key) => composerDrafts.subscribe(key, null, listener));
      return () => {
        for (const stop of stops) stop();
      };
    },
    [keys],
  );
  const read = () => {
    const drafts = keys.map((key) => composerDrafts.draft(key));
    const current = held.current;
    if (drafts.length === current.drafts.length && drafts.every((draft, index) => draft === current.drafts[index])) {
      return current.byKey;
    }
    held.current = { drafts, byKey: Object.fromEntries(keys.map((key, index) => [key, drafts[index]!])) };
    return held.current.byKey;
  };
  return useSyncExternalStore(subscribe, read, read);
}
