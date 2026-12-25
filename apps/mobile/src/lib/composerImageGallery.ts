import { imageMimeType } from "@solus-mobile/lib/shared/image";
import type { FilePreviewItem } from "../components/ui/FilePreviewModal.types";
import { isFileBackedComposerAttachment, type DraftComposerAttachment } from "./composerImages";
import { remoteAttachmentImageSource } from "./filePreviewGallery";

export function composerImageGallery(
  attachments: readonly DraftComposerAttachment[],
  environmentId?: string,
  annotationAction?: (attachment: DraftComposerAttachment) => (() => void) | undefined,
): FilePreviewItem[] {
  return attachments.flatMap((attachment): FilePreviewItem[] => {
    if (attachment.type !== "image" && imageMimeType(attachment) === null) return [];
    if (environmentId !== undefined && attachment.uploadedAttachmentId) {
      return [
        remoteAttachmentImageSource(environmentId, attachment.uploadedAttachmentId, attachment),
      ];
    }
    const onAnnotate = annotationAction?.(attachment);
    if (isFileBackedComposerAttachment(attachment)) {
      return [{ kind: "image", name: attachment.name, attachment, onAnnotate }];
    }
    return attachment.type === "image"
      ? [{ kind: "image", name: attachment.name, onAnnotate, uri: attachment.dataUrl ?? attachment.previewUri }]
      : [];
  });
}
