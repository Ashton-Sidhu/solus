import { imageMimeType } from "@t3tools/shared/image";
import { useLayoutEffect, useRef, useState } from "react";
import { canReadDraftImage, prepareEditedDraftImage, readDraftImage } from "../../lib/draftImageAttachment";
import {
  removePersistedComposerAttachmentFile,
  type DraftComposerAttachment,
  type DraftComposerImageAttachment,
} from "../../lib/composerImages";
import { startComposerDraftOperation } from "../../state/composerDraftOperations";
import { replaceComposerDraftImage } from "../../state/use-composer-drafts";

export type SaveHostDraftImage = (
  original: DraftComposerAttachment,
  replacement: DraftComposerImageAttachment,
  isCurrent: () => boolean,
) => Promise<void>;

function sourceOf(attachment: DraftComposerAttachment) {
  const mimeType = imageMimeType(attachment);
  const uri = attachment.fileUri ?? (attachment.type === "image" ? attachment.dataUrl ?? attachment.previewUri : "");
  return mimeType && canReadDraftImage(uri) ? { uri, mimeType } : null;
}

export function useDraftImageEdit({
  draftKey, scope, hostMedia, saveHostImage, onClose,
}: {
  draftKey: string;
  scope: string;
  hostMedia?: readonly DraftComposerAttachment[];
  saveHostImage?: SaveHostDraftImage;
  onClose: () => void;
}) {
  const [editor, setEditor] = useState<{
    owner: string;
    attachment: DraftComposerAttachment;
    source: { uri: string; mimeType: string };
    isHostImage: boolean;
  } | null>(null);
  const owner = JSON.stringify([draftKey, scope]);
  const active = useRef<string | null>(owner);
  useLayoutEffect(() => {
    active.current = owner;
    setEditor((current) => current?.owner === owner ? current : null);
    return () => { active.current = null; };
  }, [owner]);
  const currentEditor = editor?.owner === owner ? editor : null;

  const canEdit = (attachment: DraftComposerAttachment) =>
    (saveHostImage !== undefined || !hostMedia?.includes(attachment)) && sourceOf(attachment) !== null;

  const open = (attachment: DraftComposerAttachment) => {
    const source = sourceOf(attachment);
    if (!source) return;
    setEditor({ owner, attachment, source, isHostImage: hostMedia?.includes(attachment) === true });
  };

  const save = async (base64: string) => {
    if (!currentEditor) return;
    const { attachment, isHostImage } = currentEditor;
    const operation = startComposerDraftOperation(draftKey);
    const isCurrent = () => active.current === owner && !operation.signal.aborted;
    try {
      const edited = await prepareEditedDraftImage(attachment.name, base64);
      try {
        if (!isCurrent()) throw new Error("The draft changed. Open the image again to edit it.");
        if (isHostImage && saveHostImage) {
          await saveHostImage(attachment, edited, isCurrent);
        } else if (!replaceComposerDraftImage(draftKey, attachment, edited)) {
          throw new Error("The draft changed. Open the image again to edit it.");
        }
      } catch (error) {
        if (edited.fileUri) await removePersistedComposerAttachmentFile(edited.fileUri);
        throw error;
      }
    } finally {
      operation.finish();
    }
  };
  const close = () => {
    setEditor(null);
    onClose();
  };

  return {
    canEdit,
    open,
    editorProps: currentEditor ? {
      name: currentEditor.attachment.name,
      readImage: () => readDraftImage(currentEditor.source.uri, currentEditor.source.mimeType),
      onSave: save,
      onClose: close,
    } : null,
  };
}
