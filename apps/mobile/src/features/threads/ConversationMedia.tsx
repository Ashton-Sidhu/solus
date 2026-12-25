import { useState } from "react";
import { Image, Pressable, View } from "react-native";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { conversationImagePreview, hostRequest, type ConversationImage, type Source } from "./session-media";
export { conversationImageSource, resolveConversationImage } from "./session-media";
import {
  useHostMediaUrl,
} from "@solus-mobile/features/files/host-media-url";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { AppText } from "../../components/ui/AppText";
import { solus } from "../../runtime";
import { useHostConnection } from "@solus-mobile/features/hosts/use-host-api";

export function ConversationMedia({
  store,
  source,
  label,
  file = false,
  height = 180,
  gallery,
}: {
  store: ConversationStore;
  source: Source;
  label: string;
  file?: boolean;
  height?: number;
  gallery?: readonly ConversationImage[];
}) {
  const imageFrame = { width: "100%", height } as const;
  const { hostId } = store.controller;
  const [preview, setPreview] = useState<FilePreviewSource | null>(null);
  const [failed, setFailed] = useState(false);
  const request = hostRequest(store, source);
  const connection = useHostConnection(solus.connections, hostId);
  const { state, refresh } = useHostMediaUrl(connection, request);
  const uri = "uri" in source ? source.uri : state.kind === "ready" ? state.url : null;
  if (failed || (!uri && state.kind === "failed"))
    return (
      <Pressable
        accessibilityRole="button"
        className={file ? undefined : "items-center justify-center rounded-[10px] bg-md-code-bg"}
        style={file ? undefined : imageFrame}
        onPress={() => {
          setFailed(false);
          void refresh();
        }}
      >
        <AppText className={file ? "py-2 font-medium" : "px-3 text-center text-xs text-foreground-muted"}>
          {label} · Retry
        </AppText>
      </Pressable>
    );
  if (!uri)
    return file ? (
      <AppText className="py-2 text-foreground-muted">{label} · Loading…</AppText>
    ) : (
      <View style={imageFrame} className="items-center justify-center rounded-[10px] bg-md-code-bg">
        <AppText className="px-3 text-center text-xs text-foreground-muted">{label} · Loading…</AppText>
      </View>
    );
  return (
    <View className="gap-1">
      <Pressable
        accessibilityRole={file ? "button" : "imagebutton"}
        accessibilityLabel={label}
        onPress={() => setPreview(file
          ? { uri, name: label, kind: /\.pdf$/i.test(label) ? "pdf" : "document" }
          : conversationImagePreview(store, source, uri, label, gallery))}
      >
        {file ? (
          <AppText className="py-2 font-medium">{label}</AppText>
        ) : (
          <Image
            accessibilityLabel={label}
            resizeMode="contain"
            source={{ uri }}
            style={imageFrame}
            onError={() => setFailed(true)}
          />
        )}
      </Pressable>
      {preview && (
        <FilePreviewModal
          source={preview}
          onRequestClose={() => setPreview(null)}
          onOpenError={() => {
            setPreview(null);
            setFailed(true);
          }}
        />
      )}
    </View>
  );
}
