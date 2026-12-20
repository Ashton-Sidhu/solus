import { useListened } from "@solus-mobile/app/app-context";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import {
  formatFilePathForClipboard,
  type MediaActionId,
} from "@solus-mobile/lib/client/mediaActions";
import { useNavigation } from "@react-navigation/native";
import * as Haptics from "expo-haptics";
import { msg, useGT } from "gt-react-native";
import { useEffect, useRef, useState } from "react";

import * as Dialog from "../../components/ui/Dialog";
import { m } from "../../i18n/messages";
import {
  downloadAndShareAttachment,
  downloadAttachmentForPreview,
  shareLocalAttachment,
} from "../../lib/attachmentDownload";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { loadLocalAttachmentPreview } from "../../lib/localAttachmentPreview";
import { normalizeNativeMarkdownUrl } from "../../lib/markdownLinks";
import type { AttachPreviewFile, MediaActionsSource } from "../../lib/mediaActionsSource";
import { canSaveImageToLibrary, saveImageToLibrary } from "../../lib/saveImageToLibrary";
import { solus } from "../../runtime";

type MediaMenuActionId = MediaActionId | "add-to-chat" | "annotate";

function mayReadHostMedia(hostId: string | null): boolean {
  return hostId === null || solus.connections.may(hostId, "host.files.read");
}

export function useMediaActions(
  source: MediaActionsSource | undefined,
  onOpenFile?: () => void,
  options?: {
    readonly getSaveImageSignal?: () => AbortSignal;
    readonly onAttachFile?: AttachPreviewFile | undefined;
  },
) {
  const navigation = useNavigation();
  const gt = useGT();
  const mediaHostId =
    source &&
    "resource" in source &&
    (source.resource._tag === "workspace-file" || source.resource._tag === "media-file")
      ? source.environmentId
      : null;
  const canReadMedia = useListened(solus.connections.changes, () => mayReadHostMedia(mediaHostId));
  const controller = useRef<AbortController | null>(null);
  const [busy, setBusy] = useState<"share" | "save-image" | "attach-file" | null>(null);
  useEffect(() => () => controller.current?.abort(), []);

  const run = (
    kind: NonNullable<typeof busy>,
    task: (source: MediaActionsSource, signal: AbortSignal) => Promise<void>,
  ) => {
    if (!source || controller.current || !mayReadHostMedia(mediaHostId)) return;
    const request = new AbortController();
    controller.current = request;
    setBusy(kind);
    const signal = kind === "save-image" && options?.getSaveImageSignal
      ? options.getSaveImageSignal()
      : request.signal;
    return task(source, signal)
      .catch((error: unknown) => {
        if (!signal.aborted) {
          Dialog.alert(
            kind === "share"
              ? m(msg("Could not share file"))
              : kind === "attach-file"
                ? m(msg("Could not attach file"))
                : m(msg("Could not save image")),
            errorDisplayMessage(error, m) ?? m(msg("Try again.")),
          );
        }
      })
      .finally(() => {
        if (controller.current === request) {
          controller.current = null;
          if (!request.signal.aborted) setBusy(null);
        }
      });
  };

  const hostUri = async (source: MediaActionsSource, signal: AbortSignal) => {
    const uri =
      "uri" in source
        ? normalizeNativeMarkdownUrl(source.uri)
        : "resource" in source
          ? await solus.assetUrls.refresh(source.environmentId, source.resource).catch(() => null)
          : null;
    if (signal.aborted || !mayReadHostMedia(mediaHostId)) return null;
    if (uri === null) {
      throw new Error(m(msg("The file could not be loaded. Reconnect and try again.")));
    }
    return uri;
  };

  const share = () =>
    run("share", async (source, signal) => {
      if ("attachment" in source) {
        const preview = await loadLocalAttachmentPreview(source.attachment, signal);
        if (!preview) return;
        try {
          await preview.share(signal, source.sourceIdentifier);
        } finally {
          preview.dispose();
        }
        return;
      }
      const uri = await hostUri(source, signal);
      if (uri === null) return;
      const input = {
        attachment: { name: source.name, mimeType: source.mimeType },
        signal,
        sourceIdentifier: source.sourceIdentifier,
      };
      if (/^(file|content):/i.test(uri)) await shareLocalAttachment({ ...input, uri });
      else await downloadAndShareAttachment({ ...input, url: uri });
    });

  const localMediaFile = async (
    source: MediaActionsSource,
    signal: AbortSignal,
    allowInlineImage = false,
  ) => {
    if ("attachment" in source) return loadLocalAttachmentPreview(source.attachment, signal);
    const uri = await hostUri(source, signal);
    if (uri === null) return null;
    if (/^(file|content):/i.test(uri)) return { uri, dispose: () => {} };
    return downloadAttachmentForPreview({
      url: uri,
      attachment: { name: source.name, mimeType: source.mimeType },
      signal,
      allowInlineImage,
    });
  };

  const saveImage = () =>
    run("save-image", async (source, signal) => {
      const file = await localMediaFile(source, signal);
      if (!file) return;
      if (signal.aborted) {
        file.dispose();
        return;
      }
      try {
        await saveImageToLibrary(file.uri, source.mimeType, source.name);
      } finally {
        file.dispose();
      }
      void Haptics.notificationAsync(Haptics.NotificationFeedbackType.Success).catch(() => {});
    });

  const reference = source?.reference;
  const onAttachFile = options?.onAttachFile;
  const relativePath = reference?.kind === "file" ? reference.relativePath : undefined;
  const threadId = source && "threadId" in source ? source.threadId : undefined;
  const actions: { id: MediaMenuActionId; title: string; run: () => void; disabled?: boolean }[] =
    source
      ? [
          ...(onAttachFile
            ? [
                {
                  id: "add-to-chat" as const,
                  title: gt("Add to chat"),
                  disabled: busy !== null || !canReadMedia,
                  run: () =>
                    run("attach-file", (source) =>
                      onAttachFile(async (signal) => {
                        const file = await localMediaFile(source, signal, true);
                        return file && { ...file, name: source.name, mimeType: source.mimeType };
                      }),
                    ),
                },
              ]
            : []),
          ...(reference?.kind === "file"
            ? [
                {
                  id: "copy-full-path" as const,
                  title: gt("Copy full path"),
                  run: () => copyTextWithHaptic(formatFilePathForClipboard(reference.path)),
                },
              ]
            : []),
          ...(relativePath && reference?.kind === "file"
            ? [
                {
                  id: "copy-relative-path" as const,
                  title: gt("Copy relative path"),
                  run: () =>
                    copyTextWithHaptic(formatFilePathForClipboard(relativePath, reference.path)),
                },
              ]
            : []),
          ...(reference?.kind === "url"
            ? [
                {
                  id: "copy-url" as const,
                  title: gt("Copy URL"),
                  run: () => copyTextWithHaptic(reference.url),
                },
              ]
            : []),
          ...(relativePath && "environmentId" in source && threadId !== undefined
            ? [
                {
                  id: "open-file" as const,
                  title: gt("Open in file viewer"),
                  disabled: !canReadMedia,
                  run: () => {
                    if (!mayReadHostMedia(mediaHostId)) return;
                    onOpenFile?.();
                    navigation.navigate("ThreadFile", {
                      environmentId: String(source.environmentId),
                      threadId: String(threadId),
                      path: relativePath.split("/"),
                    });
                  },
                },
              ]
            : []),
          ...(canSaveImageToLibrary(source.mimeType)
            ? [
                {
                  id: "save-image" as const,
                  title: busy === "save-image" ? gt("Saving image…") : gt("Save image"),
                  run: saveImage,
                  disabled: busy !== null || !canReadMedia,
                },
              ]
            : []),
          {
            id: "save" as const,
            title:
              busy === "share"
                ? gt("Opening share sheet…")
                : canSaveImageToLibrary(source.mimeType)
                  ? gt("Share", { $context: "verb, opens the system share sheet" })
                  : gt("Save or share"),
            run: share,
            disabled: busy !== null || !canReadMedia,
          },
        ]
      : [];
  return {
    title: reference?.kind === "file" ? reference.path : reference?.url,
    actions,
    sharing: busy === "share",
    share,
  };
}
