import { useState } from "react";
import { Image, Pressable, View } from "react-native";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { conversationImagePreview, hostRequest, type Source } from "./session-media";
export { conversationImageSource, resolveConversationImage } from "./session-media";
import {
  useHostMediaUrl,
} from "@solus-mobile/features/files/host-media-url";
import { FilePreviewModal } from "../../components/ui/FilePreviewModal";
import { AppText } from "../../components/ui/AppText";
import { solus } from "../../runtime";
import { useHostConnection } from "@solus-mobile/features/hosts/use-host-api";

const IMAGE_FRAME_STYLE = { width: "100%", height: 180 } as const;

export function ConversationMedia({
  store,
  source,
  label,
  file = false,
  allowAttach = true,
}: {
  store: ConversationStore;
  source: Source;
  label: string;
  file?: boolean;
  allowAttach?: boolean;
}) {
  const { hostId } = store.controller;
  const [open, setOpen] = useState(false);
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
        style={file ? undefined : IMAGE_FRAME_STYLE}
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
      <View style={IMAGE_FRAME_STYLE} className="items-center justify-center rounded-[10px] bg-md-code-bg">
        <AppText className="px-3 text-center text-xs text-foreground-muted">{label} · Loading…</AppText>
      </View>
    );
  return (
    <View className="gap-1">
      <Pressable
        accessibilityRole={file ? "button" : "imagebutton"}
        accessibilityLabel={label}
        onPress={() => setOpen(true)}
      >
        {file ? (
          <AppText className="py-2 font-medium">{label}</AppText>
        ) : (
          <Image
            accessibilityLabel={label}
            resizeMode="contain"
            source={{ uri }}
            style={IMAGE_FRAME_STYLE}
            onError={() => setFailed(true)}
          />
        )}
      </Pressable>
      {open && (
        <FilePreviewModal
          source={file
            ? { uri, name: label, kind: /\.pdf$/i.test(label) ? "pdf" : "document" }
            : conversationImagePreview(store, source, uri, label, allowAttach)}
          allowAttach={allowAttach}
          onRequestClose={() => setOpen(false)}
          onOpenError={() => {
            setOpen(false);
            setFailed(true);
          }}
        />
      )}
    </View>
  );
}
