import type { ComposerMediaSource } from "../../lib/composerMediaLibrary";
import { useCallback, useEffect, useLayoutEffect, useMemo, useRef, useSyncExternalStore } from "react";
import { Alert } from "react-native";
import { File } from "expo-file-system";
import { useNavigation } from "@react-navigation/native";
import { msg } from "gt-react-native";
import { MAX_ATTACHMENT_UPLOAD_BYTES } from "@solus/contracts/rpc";
import { MAX_VIDEO_UPLOAD_BYTES, videoMimeType } from "@solus/contracts/media-types";
import { isSessionBusyStatus, type HostCapabilities } from "@solus/contracts/types";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { PickedFile } from "@solus-mobile/features/conversation/lib/attachments";
import { composerDelivery, type FollowUpAction } from "@solus-mobile/features/composer/composer-send";
import { useDevicePreference } from "@solus-mobile/app/use-device-preference";
import { followUpBehaviorPreference, rawAudioPreference } from "@solus-mobile/features/preferences/device-preference-fields";
import { pickComposerFiles } from "@solus-mobile/features/threads/composer-attachment-pickers";
import { parseSideChatCommand } from "@solus-mobile/lib/shared/composerTrigger";
import { imageMimeType } from "@solus-mobile/lib/shared/image";
import { PROVIDER_SEND_TURN_MAX_ATTACHMENTS } from "@solus-mobile/lib/client/contracts/chatAttachment";
import type { AttachPreviewImage } from "../../components/ui/FilePreviewModal.types";
import type { AttachPreviewFile } from "../../lib/mediaActionsSource";
import {
  convertPastedImagesToAttachments,
  convertPastedMediaToAttachments,
  createComposerFileAttachment,
  pickComposerMedia,
} from "../../lib/composerImages";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { m } from "../../i18n/messages";
import { prepareEditedDraftImage } from "../../lib/draftImageAttachment";
import { takeComposerMedia } from "./composer-media";
import { solus } from "../../runtime";
import { incomingShareImports } from "../sharing/IncomingShareProvider";
import {
  getComposerDraftSnapshot,
  appendComposerDraftAttachments,
  scheduleUnusedComposerAttachmentCleanup,
  hasComposerDraftOperations,
  isComposerContextImporting,
  clearComposerDraftContent,
  removeComposerDraftAttachment,
  sameComposerDraftState,
  setComposerDraftText,
  startComposerDraftOperation,
} from "./composer-drafts";
import { draftAttachmentFile, submitComposerDraft } from "./composer-send";
import {
  changeQueuedEditUploads,
  composerDraftKeyOf,
  endQueuedRunEdit,
  getQueuedRunEdit,
  keptQueuedEditAttachments,
  queuedEditDraftKey,
  removeQueuedRunEditAttachment,
  setQueuedEditPicking,
  startQueuedRunEditSave,
  useQueuedRunEdit,
} from "./queued-edit";
import { saveHostQueuedRunEdit } from "./queued-edit-host";
import { sendPermissionFeedback } from "./session-requests";
import type { PendingPermission } from "@solus-mobile/features/conversation/lib/pending-requests";
import { hostReadScope, useHostReadScope } from "./session-screen-answers";
import type { SaveHostDraftImage } from "./useDraftImageEdit";
import { useReplyDestination } from "./use-reply-destination";
import { useHostConnection } from "@solus-mobile/features/hosts/use-host-api";

type PickResult = { readonly files: PickedFile[]; readonly error?: string | null };
type LoadPreviewFile = Parameters<AttachPreviewFile>[0];
export type BeforeDispatch = (
  text: string,
  hasAttachmentsOrContext: boolean,
) => Promise<boolean | "responded">;

const noCapabilities = () => () => {};

export function useHostCapability(hostId: string, read: (capabilities: HostCapabilities) => boolean): boolean {
  const facts = useHostConnection(solus.connections, hostId)?.facts;
  useEffect(() => { facts?.ensure("capabilities"); }, [facts]);
  return useSyncExternalStore(
    useCallback((notify: () => void) => facts?.subscribe(notify) ?? noCapabilities(), [facts]),
    () => {
      const capabilities = facts?.value("capabilities");
      return capabilities ? read(capabilities) : false;
    },
  );
}

export function useSessionComposer(input: {
  readonly store: ConversationStore;
  readonly hostId: string;
  readonly sessionId: string;
  readonly inputKey: string;
  readonly showingDraft: boolean;
  readonly shareFlowKey?: string;
}) {
  const { store, hostId, sessionId, inputKey, showingDraft, shareFlowKey } = input;
  const { controller } = store;
  const navigation = useNavigation();
  const replyDestination = useReplyDestination();
  const rawAudio = useDevicePreference(solus.devicePreferences, rawAudioPreference) ?? false;
  const followUpBehavior = useDevicePreference(solus.devicePreferences, followUpBehaviorPreference) ?? "queue";
  const threadKey = scopedThreadKey(hostId, sessionId);
  const edit = useQueuedRunEdit(threadKey);
  const composerKey = edit ? queuedEditDraftKey(threadKey, edit.runId) : inputKey;
  const connectionScope = useHostReadScope(hostId);
  const sideChatCommands = useHostCapability(hostId, (capabilities) => capabilities.sessionComposer?.sideChatCommands === true);
  const attachUpload = useHostCapability(hostId, (capabilities) => capabilities.attachUpload === true);
  const offersSideChat = !showingDraft && controller.mayDrive && sideChatCommands;
  const activeComposer = useRef<string | null>(composerKey);
  const attachingPreview = useRef<string | null>(null);
  useLayoutEffect(() => {
    activeComposer.current = composerKey;
    return () => { activeComposer.current = null; };
  }, [composerKey]);

  return useMemo(() => {
    const editKey = edit ? { threadKey, runId: edit.runId } : null;
    const currentEdit = () => {
      const current = getQueuedRunEdit(threadKey);
      return current && editKey && current.runId === editKey.runId ? current : null;
    };
    const currentDraftKey = () => composerDraftKeyOf(threadKey, inputKey);
    const othersRunning = () =>
      isSessionBusyStatus(store.metaSnapshotOf().status) && controller.othersTurnAuthor !== null;

    const existingMediaCount = () => {
      const meta = store.metaSnapshotOf();
      const draft = getComposerDraftSnapshot(composerKey);
      const live = currentEdit();
      return (live
        ? keptQueuedEditAttachments(live, draft.context).length + live.uploads.length
        : meta.attachments.length + meta.uploading + meta.failedAttachments.length) +
        draft.attachments.length;
    };

    const attachRecording = async (uri: string, signal: AbortSignal) => {
      const current = () => !signal.aborted && connectionScope === hostReadScope(hostId) &&
        composerKey === currentDraftKey() && controller.mayDrive && controller.mayAttachAudio;
      if (!current()) throw new Error(m(msg("This draft is no longer available.")));
      const names = new Set(getComposerDraftSnapshot(composerKey).attachments.map((item) => item.name));
      let name = "Voice.m4a";
      for (let n = 2; names.has(name); n++) name = `Voice ${n}.m4a`;
      const attachment = await createComposerFileAttachment({
        uri, name, mimeType: "audio/mp4", sizeBytes: null, maxBytes: MAX_ATTACHMENT_UPLOAD_BYTES,
      });
      if (!current() || existingMediaCount() >= PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
        scheduleUnusedComposerAttachmentCleanup([attachment]);
        if (!current()) throw new Error(m(msg("This draft is no longer available.")));
        throw new Error(m(msg("You can attach up to {max} files per message.", { max: PROVIDER_SEND_TURN_MAX_ATTACHMENTS })));
      }
      appendComposerDraftAttachments(composerKey, [attachment]);
    };

    const pickInto = async (
      pick: (isCurrent: () => boolean, signal: AbortSignal) => Promise<PickResult>,
      errorTitle: string,
      onPreviewReady?: () => void,
    ) => {
      if (!controller.mayDrive) return false;
      const live = currentEdit();
      if (editKey && (!live || live.picking || live.saving || hasComposerDraftOperations(composerKey))) return false;
      if (editKey) setQueuedEditPicking(editKey.threadKey, editKey.runId, true);
      const operation = startComposerDraftOperation(composerKey);
      const isCurrent = () => !operation.signal.aborted &&
        connectionScope === hostReadScope(hostId) && composerKey === currentDraftKey() &&
        activeComposer.current === composerKey && controller.mayDrive;
      const reportFailure = () => {
        if (isCurrent()) Alert.alert(errorTitle, "Check the file and the host connection, then try again.");
      };
      let ok = false;
      try {
        const { files, error } = await pick(isCurrent, operation.signal);
        if (isCurrent()) {
          if (error) Alert.alert(errorTitle, error);
          if (files.length) {
            if (editKey) {
              const uploads = await controller.uploadPickedFiles(files);
              if (isCurrent()) {
                changeQueuedEditUploads(editKey.threadKey, editKey.runId, (old) => [
                  ...old,
                  ...uploads.map((file, i) => ({ ...file, previewUri: files[i]!.uri, draftAttachmentId: files[i]!.draftAttachmentId })),
                ]);
                onPreviewReady?.();
                ok = !error;
              }
            } else {
              void controller.attach(files).catch(reportFailure);
              onPreviewReady?.();
              ok = !error;
            }
          }
        }
      } catch {
        reportFailure();
      }
      if (editKey && activeComposer.current === composerKey) setQueuedEditPicking(editKey.threadKey, editKey.runId, false);
      operation.finish();
      return ok;
    };

    const attachPreviewFile = async (loadFile: LoadPreviewFile) => {
      await pickInto(async (isCurrent, signal) => {
        if (!isCurrent()) return { files: [] };
        const file = await loadFile(signal);
        if (!file) return { files: [] };
        try {
          if (!isCurrent()) return { files: [] };
          if (file.mimeType.startsWith("image/") || imageMimeType(file) !== null) {
            const result = await convertPastedImagesToAttachments({
              uris: [file.uri],
              previewNames: [file.name],
              existingCount: existingMediaCount(),
            });
            return { files: await takeComposerMedia(result.attachments, isCurrent), error: result.error };
          }
          const attachment = await createComposerFileAttachment({
            uri: file.uri,
            name: file.name,
            mimeType: file.mimeType || "application/octet-stream",
            sizeBytes: null,
            maxBytes: videoMimeType(file) ? MAX_VIDEO_UPLOAD_BYTES : MAX_ATTACHMENT_UPLOAD_BYTES,
          });
          return { files: await takeComposerMedia([attachment], isCurrent) };
        } finally {
          file.dispose();
        }
      }, m(msg("Could not attach file")));
    };

    const attachPreviewImage: AttachPreviewImage = async (sourceHostId, load) => {
      if (sourceHostId && sourceHostId !== hostId) return false;
      if (attachingPreview.current === composerKey || composerKey !== currentDraftKey() ||
        activeComposer.current !== composerKey || connectionScope !== hostReadScope(hostId)) return false;
      attachingPreview.current = composerKey;
      try {
        return await pickInto(async (isCurrent, signal) => {
          const image = await load(signal);
          if (!image) return { files: [] };
          try {
            if (!isCurrent()) return { files: [] };
            const result = "pngBase64" in image
              ? { attachments: [await prepareEditedDraftImage(image.name, image.pngBase64)], error: null }
              : await convertPastedImagesToAttachments({ uris: [image.uri], previewNames: [image.name] });
            const files = await takeComposerMedia(result.attachments, isCurrent);
            const meta = store.metaSnapshotOf();
            const live = currentEdit();
            const alreadyAttached = live
              ? live.uploads.map((file) => file.draftAttachmentId)
              : [
                  ...meta.attachments.map((file) => file.id),
                  ...meta.pendingImages.map((file) => file.id),
                  ...meta.failedAttachments.map((file) => file.id),
                ];
            const file = files[0];
            if (!file) return { files, error: result.error };
            const duplicate = alreadyAttached.includes(file.draftAttachmentId);
            if (!duplicate && existingMediaCount() < PROVIDER_SEND_TURN_MAX_ATTACHMENTS) {
              return { files, error: result.error };
            }
            const cached = new File(file.uri);
            if (cached.exists) cached.delete();
            return { files: [], error: duplicate ? null : `You can attach up to ${PROVIDER_SEND_TURN_MAX_ATTACHMENTS} attachments.` };
          } finally {
            if ("dispose" in image) image.dispose();
          }
        }, "Could not add the image to chat");
      } finally {
        if (attachingPreview.current === composerKey) attachingPreview.current = null;
      }
    };

    const saveDraftImage: SaveHostDraftImage = async (original, replacement, editorIsCurrent) => {
      const isCurrent = () => editorIsCurrent() && connectionScope === hostReadScope(hostId) &&
        composerKey === currentDraftKey() && activeComposer.current === composerKey && controller.mayDrive;
      const [file] = await takeComposerMedia([replacement], isCurrent);
      if (!file) throw new Error("The draft changed. Open the image again to edit it.");
      try {
        if (editKey) {
          const [uploaded] = await controller.uploadPickedFiles([file]);
          if (!isCurrent() || !uploaded) throw new Error("The draft changed. Open the image again to edit it.");
          changeQueuedEditUploads(editKey.threadKey, editKey.runId, (uploads) => uploads.map((item) =>
            item.id === original.id ? { ...uploaded, id: item.id, previewUri: file.uri } : item,
          ));
        } else {
          await controller.replaceDraftImage(original.id, file, isCurrent);
        }
      } catch (error) {
        const cache = new File(file.uri);
        if (cache.exists) cache.delete();
        throw error;
      }
    };

    const saveEdit = (draft: ReturnType<typeof getComposerDraftSnapshot>, sameDraft: () => boolean) => {
      const live = currentEdit();
      if (!editKey || !live) return null;
      if (hasComposerDraftOperations(composerKey)) {
        Alert.alert(m(msg("Could not save the queued message")), m(msg("Wait for draft changes to finish before saving.")));
        return null;
      }
      if (
        !controller.mayDrive ||
        live.picking || attachingPreview.current === composerKey ||
        (!draft.text.trim() && !draft.context?.records.length && !draft.attachments.length &&
         !keptQueuedEditAttachments(live, draft.context).length && !live.uploads.length)
      )
        return null;
      const finish = startQueuedRunEditSave(threadKey);
      if (!finish) return null;
      const scope = hostReadScope(hostId);
      const pendingUploads = draft.attachments.length
        ? controller.uploadPickedFiles(draft.attachments.map(draftAttachmentFile))
        : Promise.resolve([]);
      return pendingUploads.then((draftUploads) => {
        if (scope !== hostReadScope(hostId) || !sameDraft()) {
          finish(false);
          return null;
        }
        return saveHostQueuedRunEdit(store, live, draft, [
          ...draftUploads,
          ...live.uploads.map(({ previewUri: _previewUri, draftAttachmentId: _draftAttachmentId, ...file }) => file),
        ]).then(() => {
          const current = scope === hostReadScope(hostId);
          if (!finish(current) || !current) return null;
          if (sameDraft()) setComposerDraftText(composerKey, "");
          return live.messageId;
        });
      }).catch((error: unknown) => {
        if (finish(false) && scope === hostReadScope(hostId))
          Alert.alert("Could not edit queued message", String(error));
        return null;
      });
    };

    const send = async (
      action: FollowUpAction | undefined,
      shownPermission: PendingPermission | null,
      before: BeforeDispatch | undefined,
      onSubmitted: ((messageId: string) => void) | undefined,
      advance: boolean | undefined,
    ): Promise<string | null> => {
      const accountScope = solus.sessionCache.scope();
      const isCurrent = () => accountScope === solus.sessionCache.scope();
      if (
        composerKey !== currentDraftKey() ||
        isComposerContextImporting(composerKey) ||
        (shareFlowKey && incomingShareImports.isRunning(shareFlowKey))
      ) return null;
      const draft = getComposerDraftSnapshot(composerKey);
      if (!editKey && !before && parseSideChatCommand(draft.text) && !offersSideChat) {
        Alert.alert("Side chat not started", "This host does not support side chats.");
        return null;
      }
      const sameDraft = () => isCurrent() && sameComposerDraftState(draft, getComposerDraftSnapshot(composerKey));
      if (editKey) return saveEdit(draft, sameDraft);
      const meta = store.metaSnapshotOf();
      const hasMedia = draft.attachments.length > 0 || controller.attachments.length > 0 || controller.uploading > 0;
      if (
        (!draft.text.trim() && !draft.context?.records.length && !hasMedia) ||
        meta.questions.some((question) => !question.expired && !controller.requestWaitsOn(question))
      )
        return null;
      const permission = meta.permissions.find((item) => !item.expired && !controller.requestWaitsOn(item));
      if (before) {
        if (permission && shownPermission?.questionId !== permission.questionId) return null;
        const response = await before(draft.text.trim(), Boolean(draft.context) || hasMedia);
        if (!response || !sameDraft() || isComposerContextImporting(composerKey)) return null;
        if (response === "responded") clearComposerDraftContent(composerKey);
        if (response !== true || permission) return null;
      } else if (permission) {
        if (!controller.mayApprove || draft.context || hasMedia) return null;
        if (await sendPermissionFeedback(store, permission, draft.text) && sameDraft())
          setComposerDraftText(inputKey, "");
        return null;
      }
      if (!controller.mayDrive || !isCurrent()) return null;
      const report = (error: unknown) => {
        if (isCurrent()) Alert.alert("Send failed", error instanceof Error ? error.message : String(error));
      };
      const record = solus.threads.thread(hostId, sessionId)?.record;
      const open = advance && !showingDraft && !isSessionBusyStatus(meta.status)
        ? replyDestination({
            environmentId: hostId,
            id: sessionId,
            projectId: record?.projectRoot || record?.projectPath || meta.run.workingDirectory || "~",
          })
        : null;
      return submitComposerDraft({
        store,
        draftKey: inputKey,
        draft,
        delivery: composerDelivery({
          status: store.metaSnapshotOf().status,
          othersRunning: othersRunning(),
          followUp: action ?? followUpBehavior,
        }),
        newTask: showingDraft ? navigation : null,
        isCurrent,
        onSubmitted,
        onAccepted: open ? () => {
          if (isCurrent() && connectionScope === hostReadScope(hostId) && navigation.isFocused() && activeComposer.current === composerKey) open();
        } : undefined,
        report,
      });
    };

    return {
      composerKey,
      edit,
      followUpBehavior,
      offersSideChat,
      attachRecording: rawAudio && attachUpload ? attachRecording : undefined,
      send,
      changeDraftText(value: string) {
        setComposerDraftText(currentDraftKey(), value);
      },
      cancelEdit() {
        endQueuedRunEdit(threadKey);
      },
      removeEditAttachment(attachmentId: string) {
        removeQueuedRunEditAttachment(threadKey, attachmentId);
      },
      pickMedia: (source: ComposerMediaSource, onImagesSelected: (uris: readonly string[]) => void, onPreviewReady?: () => void) =>
        pickInto(async (isCurrent) => {
          const result = await pickComposerMedia({
            source,
            existingCount: existingMediaCount(),
            maxVideoBytes: MAX_VIDEO_UPLOAD_BYTES,
            acceptSelection: isCurrent,
            onImagesSelected,
          });
          return { files: await takeComposerMedia(result.attachments, isCurrent), error: result.error };
        }, source === "camera" ? m(msg("Could not attach photo")) : "Could not attach photo or video", onPreviewReady),
      async pickFiles() {
        await pickInto(async () => ({ files: await pickComposerFiles("chat") }), "Could not attach file");
      },
      pasteImages: (uris: ReadonlyArray<string>, onPreviewReady: () => void) => pickInto(async (isCurrent) => {
        const result = await convertPastedMediaToAttachments({
          uris,
          existingCount: existingMediaCount(),
          maxVideoBytes: MAX_VIDEO_UPLOAD_BYTES,
        });
        return { files: await takeComposerMedia(result.attachments, isCurrent), error: result.error };
      }, "Could not paste media", onPreviewReady),
      attachPreviewImage: controller.mayDrive && !edit?.saving ? attachPreviewImage : undefined,
      attachPreviewFile: controller.mayDrive && attachUpload ? attachPreviewFile : undefined,
      saveDraftImage: controller.mayDrive ? saveDraftImage : undefined,
      retryAttachment(id: string) {
        void controller.retryAttachment(id);
      },
      removeAttachment(id: string) {
        if (editKey && !getComposerDraftSnapshot(composerKey).attachments.some((attachment) => attachment.id === id)) {
          changeQueuedEditUploads(editKey.threadKey, editKey.runId, (uploads) => uploads.filter((file) => file.id !== id));
          return;
        }
        removeComposerDraftAttachment(composerKey, id);
        controller.removeAttachment(id);
      },
    };
  }, [
    store, controller, hostId, sessionId, inputKey, showingDraft, shareFlowKey, threadKey, edit, composerKey,
    connectionScope, offersSideChat, attachUpload, rawAudio, followUpBehavior, navigation, replyDestination,
  ]);
}

export type SessionComposerActions = ReturnType<typeof useSessionComposer>;
