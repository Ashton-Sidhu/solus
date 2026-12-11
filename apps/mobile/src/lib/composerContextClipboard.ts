import { requireNativeModule } from "expo";
import { msg } from "gt-react-native";
import { m } from "../i18n/messages";
import type {
  ComposerContextRecord,
  ThreadContextRecord,
} from "@solus-mobile/features/composer/composer-context";
import {
  PROVIDER_SEND_TURN_MAX_ATTACHMENTS,
  PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  PROVIDER_SEND_TURN_MAX_IMAGE_BYTES,
} from "@solus-mobile/lib/client/contracts/chatAttachment";
import { COMPOSER_CONTEXT_MAX_RECORDS } from "@solus-mobile/lib/client/contracts/composerContext";
import {
  decodeComposerContextClipboardHtml,
  decodeComposerContextFragment,
  encodeComposerContextFragment,
  type ComposerContextClipboardFragment,
} from "@solus-mobile/lib/shared/composerContextClipboard";
import {
  formatComposerContextReference,
  threadContextRecord,
  threadContextsOutsideHost,
} from "@solus-mobile/features/composer/context-references";
import { replaceThreadLinks, threadLinkCandidates } from "@solus-mobile/lib/shared/threadLinks";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { solus } from "../runtime";
import { readUploadAttachmentId } from "@solus-mobile/features/files/lib/upload-attachment-id";
import type { CheckoutAsset } from "@solus-mobile/features/files/checkout-files";
import { downloadAttachmentForPreview } from "./attachmentDownload";
import {
  persistComposerAttachmentFile,
  removePersistedComposerAttachmentFile,
  type DraftComposerAttachment,
} from "./composerImages";
import { referencedComposerContext, reidentifyComposerContext } from "./composerContext";
import { uuidv4 } from "./uuid";
import {
  findLocalComposerClipboardAttachment,
} from "../features/threads/composer-drafts";
import { loadLocalAttachmentPreview } from "./localAttachmentPreview";

const NO_LINKED_HOSTS: ReadonlyMap<string, string> = new Map();

export interface NativeContextClipboard {
  readonly text: string;
  readonly fragment: string;
  readonly html: string;
}

function checkAborted(signal: AbortSignal): void {
  if (signal.aborted) throw new Error("Context import cancelled");
}

const nativeClipboard = () =>
  requireNativeModule<{
    writeContextClipboard: (text: string, fragment: string) => Promise<void>;
  }>("T3ComposerEditor");

export function writeComposerContextClipboard(
  text: string,
  fragment: ComposerContextClipboardFragment,
): Promise<void> {
  const encoded = encodeComposerContextFragment(fragment);
  if (!encoded)
    return Promise.reject(
      new Error(m(msg("This context selection is too large to copy. Select fewer items."))),
    );
  return nativeClipboard().writeContextClipboard(text, encoded);
}

export async function importComposerContextClipboard(
  input: NativeContextClipboard,
  existingCount: number,
  signal: AbortSignal,
  existingContextCount = 0,
  destinationEnvironmentId?: string,
  findRetainedAttachment?: (source: string, id: string) => DraftComposerAttachment | undefined,
) {
  const copied =
    decodeComposerContextFragment(input.fragment) ?? decodeComposerContextClipboardHtml(input.html);
  const threads = threadLinkContextReferences(
    input.text,
    copied?.records ?? [],
    (ref) => solus.sessionList.row(threadKey(ref.environmentId, ref.threadId))?.title,
    (record) =>
      destinationEnvironmentId === undefined ||
      record.environmentId === destinationEnvironmentId
        ? record.contextId
        : undefined,
  );
  const source =
    copied?.source ??
    (threads.records[0] ? { environmentId: threads.records[0].environmentId } : null);
  if (!source) return null;
  const fragment = {
    source,
    records: [
      ...(copied?.records ?? []).filter((record) =>
        threads.records.every((thread) => thread.contextId !== record.contextId),
      ),
      ...threads.records,
    ],
  };
  const selected = referencedComposerContext(threads.text, {
    version: 1,
    records: fragment.records,
  });
  const imported = reidentifyComposerContext(threads.text, selected?.records ?? [], uuidv4);
  const skippedThreads =
    destinationEnvironmentId === undefined
      ? []
      : threadContextsOutsideHost({
          text: imported.text,
          records: imported.context.records,
          hostId: destinationEnvironmentId,
          linkedHosts: NO_LINKED_HOSTS,
        });
  const skippedIds = new Set(skippedThreads.map((record) => record.contextId));
  const retained = imported.context.records.filter((record) => !skippedIds.has(record.contextId));
  if (existingContextCount + retained.length > COMPOSER_CONTEXT_MAX_RECORDS)
    throw new Error(m(msg("Remove some context items from the draft before pasting more.")));
  const attachments: DraftComposerAttachment[] = [];
  const records: ComposerContextRecord[] = [];
  const failures: string[] = [];
  try {
    for (const record of retained) {
      checkAborted(signal);
      if (!("attachmentId" in record)) {
        records.push(record);
        continue;
      }
      try {
        if (existingCount + attachments.length >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS)
          throw new Error(m(msg("Attachment limit reached")));
        const file = await importAttachment(record, fragment.source.environmentId, signal, findRetainedAttachment);
        attachments.push(file);
        records.push({ ...record, attachmentId: file.id });
      } catch (error) {
        if (signal.aborted) throw error;
        failures.push(record.name);
      }
    }
    checkAborted(signal);
    return {
      text: imported.text,
      context: { version: 1 as const, records },
      attachments,
      failures,
      skippedThreads: skippedThreads.map((record) => record.title),
    };
  } catch (error) {
    await Promise.all(
      attachments.map((attachment) =>
        attachment.fileUri
          ? removePersistedComposerAttachmentFile(attachment.fileUri)
          : Promise.resolve(),
      ),
    );
    throw error;
  }
}

async function importAttachment(
  record: Extract<ComposerContextRecord, { attachmentId: string }>,
  environmentId: string,
  signal: AbortSignal,
  findRetainedAttachment?: (source: string, id: string) => DraftComposerAttachment | undefined,
): Promise<DraftComposerAttachment> {
  checkAborted(signal);
  const local = findRetainedAttachment?.(environmentId, record.attachmentId) ??
    findLocalComposerClipboardAttachment(
    environmentId,
    record.attachmentId,
  );
  if (local) {
    if (!local.fileUri && local.type === "image" && local.dataUrl)
      return {
        ...local,
        id: uuidv4(),
        uploadedAttachmentId: undefined,
        uploadEnvironmentId: undefined,
      };
    if (local.fileUri) {
      const preview = await loadLocalAttachmentPreview(
        { ...local, fileUri: local.fileUri },
        signal,
      );
      if (!preview) throw new Error("Context import cancelled");
      try {
        return await persistImportedAttachment(record, preview.uri, signal);
      } finally {
        preview.dispose();
      }
    }
  }
  const signed = await solus.files.signAsset(environmentId, composerContextAttachmentAsset(record));
  checkAborted(signal);
  if (!signed) throw new Error(m(msg("Reconnect to the source environment")));
  const temporary = await downloadAttachmentForPreview({
    attachment: { name: record.name, mimeType: record.mimeType },
    url: signed.url,
    signal,
  });
  if (!temporary) throw new Error("Attachment import cancelled");
  try {
    return await persistImportedAttachment(record, temporary.uri, signal);
  } finally {
    temporary.dispose();
  }
}

export function composerContextAttachmentAsset(record: {
  readonly attachmentId: string;
  readonly name: string;
}): CheckoutAsset {
  const upload = readUploadAttachmentId(record.attachmentId);
  return upload
    ? { cwd: "~", ...upload }
    : { cwd: "~", assetId: record.attachmentId, name: record.name };
}

async function persistImportedAttachment(
  record: Extract<ComposerContextRecord, { attachmentId: string }>,
  uri: string,
  signal: AbortSignal,
): Promise<DraftComposerAttachment> {
  const fileUri = await persistComposerAttachmentFile(
    uri,
    record.name,
    record.kind === "image"
      ? PROVIDER_SEND_TURN_MAX_IMAGE_BYTES
      : PROVIDER_SEND_TURN_MAX_FILE_BYTES,
  );
  if (signal.aborted) {
    await removePersistedComposerAttachmentFile(fileUri);
    checkAborted(signal);
  }
  const { File } = await import("expo-file-system");
  const common = {
    id: uuidv4(),
    fileUri,
    name: record.name,
    mimeType: record.mimeType,
    sizeBytes: new File(fileUri).size,
  };
  return record.kind === "image"
    ? {
        ...common,
        type: "image",
        previewUri: fileUri,
      }
    : { ...common, type: "file" };
}

function threadLinkContextReferences(
  text: string,
  copied: readonly ComposerContextRecord[],
  title: (ref: { readonly environmentId: string; readonly threadId: string }) => string | undefined,
  accept: (record: ThreadContextRecord) => string | undefined,
): { readonly text: string; readonly records: readonly ThreadContextRecord[] } {
  const records = new Map<string, ThreadContextRecord>();
  const rewritten = replaceThreadLinks(text, (link, label) => {
    if (link.environmentId === null) return undefined;
    const candidates = threadLinkCandidates(link, link.environmentId);
    const record =
      copied.find(
        (candidate): candidate is ThreadContextRecord =>
          candidate.kind === "thread" &&
          "threadId" in candidate &&
          candidates.some(
            (ref) => ref.environmentId === candidate.environmentId && ref.threadId === candidate.threadId,
          ),
      ) ??
      candidates.flatMap((ref) => {
        const known = title(ref);
        return known === undefined
          ? []
          : [threadContextRecord({ hostId: ref.environmentId, sessionId: ref.threadId }, known)];
      })[0] ??
      threadContextRecord(
        { hostId: candidates[0]!.environmentId, sessionId: candidates[0]!.threadId },
        label?.trim() || "Thread",
      );
    const contextId = accept(record);
    if (contextId === undefined) return undefined;
    records.set(record.contextId, record);
    return formatComposerContextReference({ ...record, contextId });
  });
  return { text: rewritten, records: [...records.values()] };
}
