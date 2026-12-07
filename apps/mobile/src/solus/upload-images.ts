import { uploadAttachmentId } from "./upload-attachment-id";
import type {
  ChatAttachment,
  ChatFileAttachment,
  ChatImageAttachment,
  EnvironmentId,
  ThreadId,
} from "@t3tools/contracts";
import type { MessageAttachment } from "@solus-mobile/features/conversation/lib/message-attachments";
import type { PickedFile, UploadedAttachment } from "@solus-mobile/features/conversation/lib/attachments";
import type { DraftComposerAttachment, DraftComposerImageAttachment, DraftComposerFileAttachment } from "../lib/composerImages";
import type { FilePreviewItem } from "../components/ui/FilePreviewModal.types";
import { attachmentKind, storedAttachmentImageMime, videoMimeType } from "@solus/contracts/media-types";
import { hostPathBaseName, UPLOAD_NAME_PREFIX } from "@solus/contracts/host-path";
import { imageMimeType } from "@t3tools/shared/image";
import { rememberSentImage, sentImageHandoff } from "../lib/sentImageHandoff";
import { rememberSentVideo, sentVideoHandoff } from "../lib/sentVideoHandoff";
import { aliasVideoThumbnail } from "../lib/videoThumbnails";

import type { QueueAttachment } from "@solus/contracts/session-queue";
export function queueChatAttachment(
  a: QueueAttachment,
  resolvePath: (path: string, refresh?: boolean) => Promise<string>,
  sessionId?: string,
): ChatAttachment {
  const item = {
    id: a.id,
    name: a.name,
    sizeBytes: a.size ?? 0,
    mimeType: a.mimeType ?? (a.type === "image" ? "image/png" : "application/octet-stream"),
  };
  if (a.type === "image" && (a.dataUrl || a.hostPath)) {
    const image: UploadImage = {
      ...item,
      type: "image",
      preview: a.dataUrl
        ? { uri: a.dataUrl }
        : { path: a.hostPath!, resolveUrl: (refresh) => resolvePath(a.hostPath!, refresh) },
    };
    return image;
  }
  if (a.type === "file" && a.hostPath) {
    const path = a.hostPath;
    const mimeType = storedAttachmentImageMime(path, a);
    if (mimeType) {
      const image: UploadImage = {
        ...item,
        type: "image",
        name: hostPathBaseName(path).replace(UPLOAD_NAME_PREFIX, ""),
        mimeType,
        preview: { path, resolveUrl: (refresh) => resolvePath(path, refresh) },
      };
      return image;
    }
  }
  if (a.type === "file" && a.hostPath && videoMimeType(a)) {
    const path = a.hostPath;
    const handoff = sessionId ? sentVideoHandoff("", -1, sessionId, path) : undefined;
    const video: UploadVideo = {
      ...item,
      type: "file",
      mimeType: videoMimeType(a)!,
      videoPreview: {
        ...(handoff && { uri: handoff.uri }),
        path,
        resolveUrl: (refresh) => resolvePath(path, refresh),
      },
    };
    return video;
  }
  return { ...item, type: a.type };
}
interface UploadImage extends ChatImageAttachment {
  readonly preview:
    | { uri: string }
    | { path: string; resolveUrl: (refresh?: boolean) => Promise<string> };
}
export function isUploadImage(a: ChatAttachment): a is UploadImage {
  return a.type === "image" && "preview" in a;
}

export interface UploadVideo extends ChatFileAttachment {
  readonly videoPreview:
    | { readonly uri: string; readonly path?: string; readonly resolveUrl?: (refresh?: boolean) => Promise<string> }
    | { readonly path?: string; readonly resolveUrl: (refresh?: boolean) => Promise<string> };
}
export function isUploadVideo(a: ChatAttachment): a is UploadVideo {
  return a.type === "file" && "videoPreview" in a;
}

export function messageAttachments(
  sessionId: string,
  messageId: string,
  attachments: readonly MessageAttachment[],
  resolvePath: (path: string, refresh?: boolean) => Promise<string>,
): ChatAttachment[] {
  let mediaIndex = 0;
  return attachments.flatMap((a, index): (UploadImage | UploadVideo | ChatAttachment)[] => {
    if (a.kind === "local-video" || (a.kind === "file" && a.video)) {
      const videoIndex = mediaIndex++;
      const hostPath = a.kind === "file" ? a.hostPath : undefined;
      const directUri = a.kind === "local-video" ? a.uri : a.localUri;
      const existingHandoff = sentVideoHandoff(messageId, videoIndex, sessionId, hostPath);
      const localUri = directUri ?? existingHandoff?.uri;
      const draftId = directUri ? a.key : existingHandoff?.draftAttachmentId;
      if (localUri) {
        rememberSentVideo(messageId, videoIndex, { uri: localUri, draftAttachmentId: draftId }, sessionId, hostPath);
      }
      if (draftId) {
        aliasVideoThumbnail(`draft:${draftId}`, JSON.stringify(["user-message-video", messageId, videoIndex]));
      }
      const videoPreview: UploadVideo["videoPreview"] =
        hostPath !== undefined
          ? {
              ...(localUri !== undefined && { uri: localUri }),
              path: hostPath,
              resolveUrl: (refresh) => resolvePath(hostPath, refresh),
            }
          : { uri: localUri ?? "" };
      return [{
        type: "file",
        id: hostPath ? uploadAttachmentId(sessionId, hostPath) : a.key,
        name: a.name,
        sizeBytes: 0,
        mimeType: videoMimeType(a) ?? "video/mp4",
        videoPreview,
      }];
    }
    if (a.kind === "file") return [{
      type: "file", id: uploadAttachmentId(sessionId,a.hostPath), name:a.name,
      mimeType:a.mimeType ?? "application/octet-stream", sizeBytes:0,
    }];
    const imageIndex = mediaIndex++;
    if (a.kind === "local-image") {
      const handoff = sentImageHandoff(messageId, imageIndex, a.key);
      if (handoff) {
        rememberSentImage(messageId, imageIndex, handoff);
      } else if (a.width !== undefined && a.height !== undefined) {
        rememberSentImage(messageId, imageIndex, { uri: a.uri, width: a.width, height: a.height });
      }
    }
    if (a.kind === "host-image") return [{
      type: "image", id: uploadAttachmentId(sessionId, a.hostPath), name: a.name,
      mimeType: a.mimeType ?? imageMimeType({ name: a.name, mimeType: "" }) ?? "image/*", sizeBytes: 0,
    }];
    const uri = a.kind === "image" ? a.dataUrl : a.uri;
    const preview = { uri };
    const mimeType =
      a.mimeType ??
      (uri?.match(/^data:(image\/[^;,]+)/i)?.[1] ||
        imageMimeType({ name: a.name, mimeType: "" }) ||
        "image/*");
    const stableId = a.kind === "local-image" && a.hostPath
      ? uploadAttachmentId(sessionId, a.hostPath)
      : "upload-" + index;
    return [
      { type: "image", id: stableId, name: a.name, mimeType, sizeBytes: 0, preview },
    ];
  });
}

export function uploadImagePreview(
  image: UploadImage,
  environmentId: EnvironmentId,
  threadId: ThreadId,
): FilePreviewItem {
  const meta = { kind: "image" as const, name: image.name, mimeType: image.mimeType };
  return "uri" in image.preview
    ? { ...meta, uri: image.preview.uri }
    : {
        ...meta,
        environmentId,
        resource: { _tag: "media-file", threadId, path: image.preview.path, hostOnly: true },
        resolveUrl: image.preview.resolveUrl,
      };
}

export function composerUploadMedia(
  sessionId: string,
  ready: readonly UploadedAttachment[],
  waiting: readonly DraftComposerImageAttachment[],
  waitingVideos: readonly DraftComposerFileAttachment[],
  failed: readonly { id: string; file: PickedFile; reason: string }[] = [],
  order: readonly string[] = [],
): DraftComposerAttachment[] {
  const combined: DraftComposerAttachment[] = [
    ...ready.flatMap((a): DraftComposerAttachment[] => {
      if (a.kind === "file" && a.localUri) {
        return [{ type: "file", id: a.id, name: a.name, mimeType: a.mimeType, sizeBytes: a.size, fileUri: a.localUri, uploadedAttachmentId:uploadAttachmentId(sessionId, a.hostPath) }];
      }
      const previewUri = a.localUri ?? a.dataUrl;
      if (a.kind !== "image" || !previewUri) return [];
      return [
        {
          type: "image",
          id: a.id,
          name: a.name,
          mimeType: a.mimeType,
          sizeBytes: a.size,
          previewUri,
        },
      ];
    }),
    ...waiting.map((image) => ({ ...image, uploading: true })),
    ...waitingVideos.map((video) => ({ ...video, uploading: true })),
    ...failed.map(({ id, file, reason }): DraftComposerAttachment => {
      const kind = attachmentKind(file);
      const fields = { id, name: file.name, mimeType: kind.mimeType, sizeBytes: file.size ?? 0, uploadFailure: reason };
      return kind.type === "image"
        ? { ...fields, type: "image", previewUri: file.uri }
        : { ...fields, type: "file", fileUri: file.uri };
    }),
  ];
  if (order.length <= 1 || combined.length <= 1) return combined;
  const rank = new Map(order.map((id, index) => [id, index]));
  return combined.sort(
    (a, b) => (rank.get(a.id) ?? Number.MAX_SAFE_INTEGER) - (rank.get(b.id) ?? Number.MAX_SAFE_INTEGER),
  );
}
