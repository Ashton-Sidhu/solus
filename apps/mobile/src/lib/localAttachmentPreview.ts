import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { videoMimeType } from "@solus-mobile/lib/shared/video";
import { msg } from "gt-react-native";
import { useEffect, useRef, useState } from "react";
import { m } from "../i18n/messages";

import type { FileBackedComposerAttachment } from "./composerImages";
import { resolveOwnedComposerAttachmentFileUri } from "./composerAttachmentFiles";
import { shareLocalAttachment, type AttachmentPreviewFile } from "./attachmentDownload";
import { retainComposerAttachmentFileForPreview } from "./composerAttachmentPreviewRetention";

export async function loadLocalAttachmentPreview(
  attachment: FileBackedComposerAttachment,
  signal: AbortSignal,
): Promise<AttachmentPreviewFile | null> {
  if (signal.aborted) return null;
  const release = retainComposerAttachmentFileForPreview(attachment);
  try {
    const { File, Paths } = await import("expo-file-system");
    if (signal.aborted) {
      release();
      return null;
    }
    const uri =
      resolveOwnedComposerAttachmentFileUri(attachment.fileUri, Paths.document.uri) ??
      attachment.fileUri;
    const file = new File(uri);
    if (!file.exists) {
      throw new Error("The local attachment file is missing.");
    }
    let disposed = false;
    return {
      uri: file.uri,
      dispose: () => {
        if (disposed) return;
        disposed = true;
        release();
      },
      share: async (shareSignal, sourceIdentifier) => {
        if (disposed || shareSignal.aborted) return;
        const releaseShare = retainComposerAttachmentFileForPreview(attachment);
        try {
          await shareLocalAttachment({
            uri: file.uri,
            attachment: {
              name: attachment.name,
              mimeType:
                attachment.type === "file"
                  ? (videoMimeType(attachment) ?? attachment.mimeType)
                  : attachment.mimeType,
            },
            signal: shareSignal,
            sourceIdentifier,
          });
        } finally {
          releaseShare();
        }
      },
    };
  } catch (cause) {
    release();
    if (signal.aborted) return null;
    throw new Error(m(msg("This attachment is no longer available. Attach the file again.")), {
      cause,
    });
  }
}

export interface LocalAttachmentPreviewState {
  readonly uri: string | null;
  readonly error: Error | null;
}

const NO_PREVIEW: LocalAttachmentPreviewState = { uri: null, error: null };

export function useLocalAttachmentPreview(
  attachment: FileBackedComposerAttachment | null,
): LocalAttachmentPreviewState {
  const [state, setState] = useState<{ readonly key: string; readonly value: LocalAttachmentPreviewState } | null>(null);
  const key = attachment === null ? null : `${attachment.id}\u0000${attachment.fileUri}`;
  const current = useRef(attachment);
  current.current = attachment;
  useEffect(() => {
    const loading = current.current;
    if (key === null || loading === null) return;
    const controller = new AbortController();
    let file: AttachmentPreviewFile | null = null;
    loadLocalAttachmentPreview(loading, controller.signal).then(
      (loaded) => {
        if (controller.signal.aborted) {
          loaded?.dispose();
          return;
        }
        file = loaded;
        if (loaded) setState({ key, value: { uri: loaded.uri, error: null } });
      },
      (cause: unknown) => {
        if (controller.signal.aborted) return;
        const message = errorDisplayMessage(cause, m) ?? m(msg("The local file is unavailable."));
        setState({ key, value: { uri: null, error: new Error(message, { cause }) } });
      },
    );
    return () => {
      controller.abort();
      file?.dispose();
    };
  }, [key]);
  return state !== null && state.key === key ? state.value : NO_PREVIEW;
}
