import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { T, useGT } from "gt-react-native";
import { m } from "../i18n/messages";

import { Button } from "./ui/Button";
import * as Dialog from "./ui/Dialog";
import type { ComposerContextRecord } from "@solus-mobile/features/composer/composer-context";
import { Pressable, View } from "react-native";
import { Image } from "expo-image";
import { useId, useState } from "react";
import type { DraftComposerAttachment } from "../lib/composerImages";
import { composerAttachmentInlineUri, isFileBackedComposerAttachment } from "../lib/composerImages";
import {
  loadLocalAttachmentPreview,
  useLocalAttachmentPreview,
} from "../lib/localAttachmentPreview";
import { downloadAndShareAttachment } from "../lib/attachmentDownload";
import { composerContextAttachmentAsset } from "../lib/composerContextClipboard";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { solus } from "../runtime";
import { AppText as Text } from "./ui/AppText";
import { FilePreviewModal } from "./ui/FilePreviewModal";
import { PresentationSource } from "./ui/NativePresentation";

export function ComposerContextAttachment(props: {
  record: Extract<ComposerContextRecord, { attachmentId: string }>;
  environmentId?: string;
  attachment?: DraftComposerAttachment;
}) {
  const gt = useGT();
  const { record, attachment } = props;
  const shareSourceIdentifier = useId();
  const local = attachment?.fileUri
    ? (attachment as DraftComposerAttachment & { fileUri: string })
    : undefined;
  const inlineUri = composerAttachmentInlineUri(attachment);
  const remoteHostId = local || inlineUri ? null : (props.environmentId ?? null);
  const remoteAsset = composerContextAttachmentAsset(record);
  const remote = useHostQuery(
    solus.files.assets,
    remoteHostId === null ? null : solus.files.assets.key(remoteHostId, remoteAsset),
  );
  const localPreview = useLocalAttachmentPreview(local ?? null);
  const error = localPreview.error ? gt("The local file is unavailable. Attach it again.") : null;
  const [sharing, setSharing] = useState(false);
  const [previewOpen, setPreviewOpen] = useState(false);
  const uri = local ? localPreview.uri : (inlineUri ?? remote.data?.url ?? null);
  const share = async () => {
    if (sharing) return;
    setSharing(true);
    const controller = new AbortController();
    try {
      if (local) {
        const preview = await loadLocalAttachmentPreview(local, controller.signal);
        if (preview) {
          try {
            await preview.share(controller.signal, shareSourceIdentifier);
          } finally {
            preview.dispose();
          }
        }
        return;
      }
      const signed = remoteHostId === null ? null : await solus.files.signAsset(remoteHostId, remoteAsset);
      if (!signed) throw new Error(gt("Reconnect to the environment and try again."));
      await downloadAndShareAttachment({
        url: signed.url,
        attachment: record,
        signal: controller.signal,
        sourceIdentifier: shareSourceIdentifier,
      });
    } catch (cause) {
      Dialog.alert(
        gt("Could not open attachment"),
        cause instanceof Error
          ? (errorDisplayMessage(cause, m) ?? cause.message)
          : gt("Try again."),
      );
    } finally {
      setSharing(false);
    }
  };
  return (
    <View className="gap-3">
      {record.kind === "image" && uri ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Preview {name}", { name: record.name })}
          onPress={() => setPreviewOpen(true)}
        >
          <Image
            source={{ uri }}
            style={{ width: "100%", height: 280 }}
            contentFit="contain"
            accessibilityLabel={record.name}
          />
        </Pressable>
      ) : null}
      {error || remote.error !== null ? (
        <Text className="text-foreground-muted">
          {error ?? <T>Attachment unavailable. Reconnect and try again.</T>}
        </Text>
      ) : null}
      <PresentationSource identifier={shareSourceIdentifier}>
        <Button
          label={sharing ? gt("Opening attachment…") : gt("Open or share attachment")}
          tone="secondary"
          disabled={sharing}
          onPress={() => void share()}
          fullWidth
          loading={sharing}
        />
      </PresentationSource>
      {previewOpen && record.kind === "image" && uri ? (
        <FilePreviewModal
          source={{
            kind: "image",
            name: record.name,
            uri,
            actionsSource: {
              name: record.name,
              mimeType: record.mimeType,
              ...(attachment && isFileBackedComposerAttachment(attachment)
                ? { attachment }
                : { uri }),
            },
          }}
          onRequestClose={() => setPreviewOpen(false)}
        />
      ) : null}
    </View>
  );
}
