import { Button } from "../../components/ui/Button";
import { Image } from "expo-image";
import { T, useGT } from "gt-react-native";
import { useEffect, useState } from "react";
import { Pressable, ScrollView, View } from "react-native";

import { AppText as Text } from "../../components/ui/AppText";
import { SymbolView } from "../../components/ui/AppSymbol";
import { isUploadImage } from "./upload-images";
import type { QueuedEditAttachment as QueuedAttachment } from "./queued-edit";

export function useQueuedAttachmentImage(attachment: QueuedAttachment): string | null {
  const preview = isUploadImage(attachment) ? attachment.preview : null;
  const direct = preview !== null && "uri" in preview ? preview.uri : null;
  const resolve = preview !== null && "resolveUrl" in preview ? preview.resolveUrl : null;
  const hostPath = preview !== null && "path" in preview ? preview.path : null;
  const [resolved, setResolved] = useState<{ readonly path: string; readonly uri: string } | null>(
    null,
  );
  useEffect(() => {
    if (hostPath === null || resolve === null) return;
    let current = true;
    void resolve().then(
      (uri) => {
        if (current) setResolved({ path: hostPath, uri });
      },
      () => {
        if (current) setResolved(null);
      },
    );
    return () => {
      current = false;
    };
  }, [hostPath]);
  return direct ?? (resolved !== null && resolved.path === hostPath ? resolved.uri : null);
}

export function ComposerQueuedEditBanner(props: {
  readonly saving: boolean;
  readonly onCancel: () => void;
}) {
  const gt = useGT();
  return (
    <View className="flex-row items-center gap-2 px-4 pb-2">
      <SymbolView name="pencil" size={12} tintColorClassName="accent-foreground-muted" />
      <Text className="min-w-0 flex-1 text-xs text-foreground-muted" numberOfLines={1}>
        <T>Editing queued message</T>
      </Text>
      <Button
        label={gt("Cancel")}
        tone="text"
        accessibilityLabel={gt("Cancel editing queued message")}
        disabled={props.saving}
        onPress={props.onCancel}
      />
    </View>
  );
}

export function ComposerQueuedEditAttachments(props: {
  readonly attachments: ReadonlyArray<QueuedAttachment>;
  readonly disabled: boolean;
  readonly onRemove: (attachmentId: string) => void;
}) {
  if (props.attachments.length === 0) return null;
  return (
    <ScrollView
      horizontal
      showsHorizontalScrollIndicator={false}
      keyboardShouldPersistTaps="always"
      className="grow-0"
      contentContainerClassName="flex-row items-center gap-2"
    >
      {props.attachments.map((attachment) => (
        <QueuedEditAttachmentChip
          key={attachment.id}
          attachment={attachment}
          disabled={props.disabled}
          onRemove={props.onRemove}
        />
      ))}
    </ScrollView>
  );
}

function QueuedEditAttachmentChip(props: {
  readonly attachment: QueuedAttachment;
  readonly disabled: boolean;
  readonly onRemove: (attachmentId: string) => void;
}) {
  const gt = useGT();
  const { attachment } = props;
  const isImage = attachment.mimeType.startsWith("image/");
  const uri = useQueuedAttachmentImage(attachment);

  return (
    <View className="max-w-[180px] flex-row items-center gap-2 rounded-xl border border-border bg-card py-1 pl-1 pr-2">
      {uri !== null ? (
        <Image
          source={uri}
          cachePolicy="memory-disk"
          contentFit="cover"
          style={{ width: 24, height: 24, borderRadius: 6 }}
          accessibilityIgnoresInvertColors
        />
      ) : (
        <View className="h-6 w-6 items-center justify-center rounded-md bg-subtle">
          <SymbolView
            name={isImage ? "photo" : "doc"}
            size={12}
            tintColorClassName="accent-icon-subtle"
          />
        </View>
      )}
      <Text className="min-w-0 shrink text-xs text-foreground" numberOfLines={1}>
        {attachment.name}
      </Text>
      <Pressable
        accessibilityRole="button"
        accessibilityLabel={gt("Remove {name}", { name: attachment.name })}
        disabled={props.disabled}
        hitSlop={8}
        onPress={() => props.onRemove(attachment.id)}
        className="active:opacity-70 disabled:opacity-40"
      >
        <SymbolView name="xmark.circle.fill" size={14} tintColorClassName="accent-icon-subtle" />
      </Pressable>
    </View>
  );
}
