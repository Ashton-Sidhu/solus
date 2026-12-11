import { uploadAttachmentId } from "./upload-attachment-id";
import type { PickedFile, UploadedAttachment } from "@solus-mobile/features/conversation/lib/attachments";
import type { DraftComposerAttachment, DraftComposerImageAttachment, DraftComposerFileAttachment } from "../../lib/composerImages";
import type { FilePreviewItem } from "../../components/ui/FilePreviewModal.types";
import { attachmentKind, storedAttachmentImageMime, videoMimeType } from "@solus/contracts/media-types";
import { hostPathBaseName, UPLOAD_NAME_PREFIX } from "@solus/contracts/host-path";
import { sentVideoHandoff } from "../../lib/sentVideoHandoff";

import type { QueueAttachment } from "@solus/contracts/session-queue";

export interface ChatImageAttachment {
  readonly type: "image";
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

export interface ChatFileAttachment {
  readonly type: "file";
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

export interface ChatDesignSelectionAttachment {
  readonly type: Exclude<QueueAttachment["type"], "image" | "file">;
  readonly id: string;
  readonly name: string;
  readonly mimeType: string;
  readonly sizeBytes: number;
}

export type ChatAttachment = ChatImageAttachment | ChatFileAttachment | ChatDesignSelectionAttachment;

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


export function uploadImagePreview(
  image: UploadImage,
  environmentId: string,
  threadId: string,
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
