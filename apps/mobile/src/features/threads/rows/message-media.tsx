import { videoMimeType } from "@solus/contracts/media-types";
import { useFocusEffect } from "@react-navigation/native";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import type { MessageAttachment } from "@solus-mobile/features/conversation/lib/message-attachments";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { Image as ExpoImage } from "expo-image";
import { useGT } from "gt-react-native";
import { useCallback, useContext, useEffect, useId, useRef, useState } from "react";
import { Pressable, StyleSheet, View } from "react-native";
import { useResolveClassNames } from "uniwind";
import { MediaVideoPlayer } from "../../../components/MediaVideoPlayer";
import { PierreEntryIcon } from "../../../components/PierreEntryIcon";
import { AppActivityIndicator } from "../../../components/ui/AppActivityIndicator";
import { SymbolView } from "../../../components/ui/AppSymbol";
import { AppText as Text } from "../../../components/ui/AppText";
import * as Dialog from "../../../components/ui/Dialog";
import { useFilePreviewGallery } from "../../../components/ui/FilePreviewGallery";
import type { FilePreviewSource } from "../../../components/ui/FilePreviewModal.types";
import { PresentationSource } from "../../../components/ui/NativePresentation";
import { downloadAndShareAttachment } from "../../../lib/attachmentDownload";
import { inlineFilePreviewKind, isPdfFile } from "../../../lib/filePreview";
import {
  rememberSentImage,
  sentImageHandoff,
  type SentImageHandoff,
} from "../../../lib/sentImageHandoff";
import { rememberSentVideo, sentVideoHandoff } from "../../../lib/sentVideoHandoff";
import { aliasVideoThumbnail } from "../../../lib/videoThumbnails";
import { conversationImagePreview, conversationImageSource, resolveConversationImage } from "../session-media";
import { MARKDOWN_IMAGE_MAX_WIDTH, resolveMarkdownImageDisplaySize } from "../markdownImageSize";
import { ThreadInlineFilePreview } from "../ThreadInlineFilePreview";
import { ThreadMediaVisibleContext } from "../ThreadMarkdownVideo";
import { ZoomableImagePressable } from "../ZoomableImagePressable";
import type { MessageFile, MessagePreviewSource } from "./message-environment";

export type ImageAttachment = Exclude<MessageAttachment, { kind: "file" | "local-video" }>;
export type VideoAttachment = Extract<MessageAttachment, { kind: "file" | "local-video" }>;
export type FileAttachment = Extract<MessageAttachment, { kind: "file" }>;

export function isImageAttachment(attachment: MessageAttachment): attachment is ImageAttachment {
  return attachment.kind !== "file" && attachment.kind !== "local-video";
}

export function isVideoAttachment(attachment: MessageAttachment): attachment is VideoAttachment {
  return attachment.kind === "local-video" || (attachment.kind === "file" && attachment.video);
}

export function isMediaAttachment(attachment: MessageAttachment): boolean {
  return isImageAttachment(attachment) || isVideoAttachment(attachment);
}

export function isPlainFileAttachment(attachment: MessageAttachment): attachment is FileAttachment {
  return (
    attachment.kind === "file" && !attachment.video && inlineFilePreviewKind(attachment) === null
  );
}

interface HostMediaUri {
  readonly uri: string | null;
  readonly cacheKey: string | undefined;
  readonly isUnavailable: boolean;
  readonly refresh: () => Promise<string | null>;
}

function useHostMediaUri(
  store: ConversationStore | null,
  hostPath: string | null,
  isWanted: boolean,
): HostMediaUri {
  const [resolved, setResolved] = useState<{ path: string; uri: string | null; cacheKey?: string } | null>(null);
  useEffect(() => {
    if (!store || hostPath === null || !isWanted) return;
    let active = true;
    resolveConversationImage(store, hostPath).then(
      (source) => {
        if (active) setResolved({ path: hostPath, ...source });
      },
      () => {
        if (active) setResolved({ path: hostPath, uri: null });
      },
    );
    return () => {
      active = false;
    };
  }, [store, hostPath, isWanted]);
  const refresh = useCallback(async () => {
    if (!store || hostPath === null) return null;
    try {
      const source = await resolveConversationImage(store, hostPath, true);
      setResolved({ path: hostPath, ...source });
      return source.uri;
    } catch {
      return null;
    }
  }, [store, hostPath]);
  const current = resolved?.path === hostPath ? resolved : null;
  return {
    uri: current?.uri ?? null,
    cacheKey: current?.cacheKey,
    isUnavailable: hostPath !== null && (store === null || (current !== null && current.uri === null)),
    refresh,
  };
}

interface ImageFrame {
  readonly className: string;
  readonly maxWidth: number | undefined;
  readonly height: number | undefined;
}

function imagePlaceholderStyle(frame: ImageFrame) {
  return frame.maxWidth !== undefined
    ? { width: Math.min(frame.maxWidth, MARKDOWN_IMAGE_MAX_WIDTH), aspectRatio: 1.3 }
    : frame.height !== undefined
      ? { height: frame.height }
      : undefined;
}

function MessageImage(
  props: ImageFrame & {
    readonly uri: string;
    readonly cacheKey: string | undefined;
    readonly accessibilityLabel: string;
    readonly handoff: SentImageHandoff | undefined;
    readonly onPress: () => void;
    readonly onLoad: (size: { readonly width: number; readonly height: number }) => void;
    readonly onError: () => void;
  },
) {
  const imageStyle = useResolveClassNames(props.className);
  const contentFit = props.maxWidth === undefined ? "cover" : "contain";
  const displaySize =
    props.maxWidth !== undefined && props.handoff !== undefined
      ? resolveMarkdownImageDisplaySize({
          sourceWidth: props.handoff.width,
          sourceHeight: props.handoff.height,
          availableWidth: props.maxWidth,
        })
      : null;
  return (
    <ZoomableImagePressable
      accessibilityRole="imagebutton"
      accessibilityLabel={props.accessibilityLabel}
      onPress={props.onPress}
      style={[imageStyle, { overflow: "hidden" }, displaySize ?? imagePlaceholderStyle(props)]}
    >
      <ExpoImage
        source={{ uri: props.uri, cacheKey: props.cacheKey }}
        cachePolicy="memory-disk"
        style={{ width: "100%", height: "100%" }}
        contentFit={contentFit}
        placeholder={props.handoff ? { uri: props.handoff.uri } : undefined}
        placeholderContentFit={contentFit}
        onLoad={(event) => props.onLoad(event.source)}
        onError={props.onError}
      />
    </ZoomableImagePressable>
  );
}

export function MessageAttachmentImage(
  props: ImageFrame & {
    readonly attachment: ImageAttachment;
    readonly messageId: string;
    readonly mediaIndex: number;
    readonly store: ConversationStore | null;
    readonly onPressPreview: (source: FilePreviewSource) => void;
  },
) {
  const gt = useGT();
  const withGallery = useFilePreviewGallery();
  const sourceIdentifier = useId();
  const { attachment, store, messageId, mediaIndex } = props;
  const hostPath = attachment.kind === "host-image" ? attachment.hostPath : null;
  const host = useHostMediaUri(store, hostPath, true);
  const retried = useRef(false);
  const remembered = sentImageHandoff(
    messageId,
    mediaIndex,
    attachment.kind === "local-image" ? attachment.key : undefined,
  );
  const handoff =
    remembered ??
    (attachment.kind === "local-image" &&
    attachment.width !== undefined &&
    attachment.height !== undefined
      ? { uri: attachment.uri, width: attachment.width, height: attachment.height }
      : undefined);
  const loadedUri =
    attachment.kind === "local-image"
      ? attachment.uri
      : attachment.kind === "image"
        ? attachment.dataUrl
        : host.uri;
  const uri = loadedUri ?? handoff?.uri ?? null;

  if (uri === null) {
    return (
      <View
        className={`${props.className} items-center justify-center`}
        style={imagePlaceholderStyle(props)}
      >
        {host.isUnavailable ? (
          <SymbolView
            name="exclamationmark.triangle"
            size={18}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        ) : (
          <AppActivityIndicator />
        )}
      </View>
    );
  }

  const image = {
    kind: "image" as const,
    name: attachment.name,
    ...(attachment.mimeType !== undefined && { mimeType: attachment.mimeType }),
  };
  return (
    <PresentationSource identifier={sourceIdentifier}>
      <MessageImage
        uri={uri}
        cacheKey={uri === host.uri ? host.cacheKey : undefined}
        className={props.className}
        maxWidth={props.maxWidth}
        height={props.height}
        accessibilityLabel={gt("Open {name}", { name: attachment.name })}
        handoff={handoff}
        onPress={() =>
          props.onPressPreview(
            withGallery({
              ...(hostPath !== null && store && host.uri !== null
                ? conversationImagePreview(store, { path: hostPath }, host.uri, attachment.name)
                : { ...image, uri }),
              sourceIdentifier,
            }),
          )
        }
        onLoad={(size) => {
          retried.current = false;
          if (handoff) rememberSentImage(messageId, mediaIndex, handoff);
          else if (size.width > 0 && size.height > 0) {
            rememberSentImage(messageId, mediaIndex, { uri, width: size.width, height: size.height });
          }
        }}
        onError={() => {
          if (hostPath === null || retried.current) return;
          retried.current = true;
          void host.refresh();
        }}
      />
    </PresentationSource>
  );
}

export function MessageAttachmentVideo(props: {
  readonly attachment: VideoAttachment;
  readonly tile?: { height: number; open: (source: MessagePreviewSource) => void } | undefined;
  readonly messageId: string;
  readonly mediaIndex: number;
  readonly sessionId: string;
  readonly store: ConversationStore | null;
  readonly onPlaybackStart: () => void;
}) {
  const { attachment, messageId, mediaIndex, sessionId } = props;
  const visible = useContext(ThreadMediaVisibleContext);
  const hostPath = attachment.kind === "file" ? attachment.hostPath : undefined;
  const directUri = attachment.kind === "local-video" ? attachment.uri : attachment.localUri;
  const thumbnailKey = JSON.stringify(["user-message-video", messageId, mediaIndex]);
  const remembered = sentVideoHandoff(messageId, mediaIndex, sessionId, hostPath);
  const localUri = directUri ?? remembered?.uri;
  const draftAttachmentId = directUri ? attachment.key : remembered?.draftAttachmentId;
  if (localUri) {
    rememberSentVideo(
      messageId,
      mediaIndex,
      { uri: localUri, ...(draftAttachmentId !== undefined && { draftAttachmentId }) },
      sessionId,
      hostPath,
    );
  }
  if (draftAttachmentId) aliasVideoThumbnail(`draft:${draftAttachmentId}`, thumbnailKey);
  const host = useHostMediaUri(
    props.store,
    localUri === undefined && hostPath !== undefined ? hostPath : null,
    visible,
  );
  const { tile, store } = props;
  const open = () => {
    if (!tile) return;
    const source = localUri ? { uri: localUri } : hostPath && conversationImageSource(hostPath);
    if (!source) return;
    const name = attachment.name;
    const mimeType = videoMimeType(attachment) ?? "video/mp4";
    if ("uri" in source) {
      const actionsSource = { name, mimeType, uri: source.uri };
      tile.open({ type: "media", ...actionsSource, actionsSource });
    } else if (store) {
      const environmentId = store.controller.hostId;
      const resource = "assetId" in source
        ? { _tag: "attachment" as const, attachmentId: source.assetId }
        : { _tag: "media-file" as const, threadId: sessionId, path: source.path, hostOnly: true as const };
      tile.open({
        type: "media", name, mimeType, environmentId, resource,
        actionsSource: { name, mimeType, environmentId, resource, threadId: sessionId },
      });
    }
  };
  return (
    <MediaVideoPlayer
      name={attachment.name}
      uri={localUri ?? host.uri}
      {...(localUri === undefined &&
        hostPath !== undefined && { resolvePlaybackUri: host.refresh })}
      thumbnailKey={thumbnailKey}
      visible={visible}
      thumbnailVisible={visible || localUri !== undefined}
      unavailable={localUri === undefined && host.isUnavailable}
      onPlaybackStart={props.onPlaybackStart}
      {...(tile ? { tileHeight: tile.height, onOpen: open } : { borderRadius: 20 })}
    />
  );
}

function collageHeight(count: number, index: number) {
  if (count === 1) return undefined;
  if (count === 2 || (count === 3 && index === 0)) return 192;
  return count === 3 ? (192 - StyleSheet.hairlineWidth) / 2 : 96;
}

export function MessageMedia(props: {
  readonly media: ReadonlyArray<MessageAttachment>;
  readonly messageId: string;
  readonly sessionId: string;
  readonly store: ConversationStore | null;
  readonly maxWidth: number;
  readonly onPressPreview: (source: MessagePreviewSource) => void;
  readonly onPlaybackStart: () => void;
}) {
  const { media } = props;
  const cells = media.map((attachment, index) => {
    const height = collageHeight(media.length, index);
    const common = { messageId: props.messageId, mediaIndex: index, store: props.store };
    return isImageAttachment(attachment) ? (
      <MessageAttachmentImage
        {...common}
        attachment={attachment}
        className="w-full bg-user-bubble-foreground/15"
        maxWidth={height === undefined ? props.maxWidth : undefined}
        height={height}
        onPressPreview={props.onPressPreview}
      />
    ) : (
      <MessageAttachmentVideo
        {...common}
        attachment={attachment}
        sessionId={props.sessionId}
        onPlaybackStart={props.onPlaybackStart}
        tile={height === undefined ? undefined : { height, open: props.onPressPreview }}
      />
    );
  });
  if (media.length === 1) {
    return (
      <View
        className="self-end overflow-hidden rounded-[20px]"
        style={{ width: isVideoAttachment(media[0]!) ? 320 : undefined, maxWidth: "100%" }}
      >
        {cells[0]}
        <View pointerEvents="none" className="absolute inset-0 rounded-[20px] border border-border" />
      </View>
    );
  }
  return (
    <View
      className="overflow-hidden rounded-[20px] bg-border"
      style={{ width: 320, maxWidth: "100%", alignSelf: "flex-end", gap: StyleSheet.hairlineWidth }}
    >
      {cells.length === 3 ? (
        <View className="flex-row" style={{ gap: StyleSheet.hairlineWidth }}>
          <View className="min-w-0" style={{ flex: 3 }}>
            {cells[0]}
          </View>
          <View className="min-w-0" style={{ flex: 2, gap: StyleSheet.hairlineWidth }}>
            {cells[1]}
            {cells[2]}
          </View>
        </View>
      ) : (
        cells
          .filter((_, index) => index % 2 === 0)
          .map((cell, index) => (
            // oxlint-disable-next-line react/no-array-index-key -- delivery changes the attachment key; position is the stable identity
            <View key={index} className="flex-row" style={{ gap: StyleSheet.hairlineWidth }}>
              <View className="min-w-0 flex-1">{cell}</View>
              {cells[index * 2 + 1] ? (
                <View className="min-w-0 flex-1">{cells[index * 2 + 1]}</View>
              ) : null}
            </View>
          ))
      )}
      <View pointerEvents="none" className="absolute inset-0 rounded-[20px] border border-border" />
    </View>
  );
}

export function MessageAttachmentFile(props: {
  readonly attachment: FileAttachment;
  readonly store: ConversationStore | null;
  readonly isStandalone: boolean;
  readonly onOpenFile: (file: MessageFile) => void;
  readonly onPlaybackStart: () => void;
}) {
  const gt = useGT();
  const sourceIdentifier = useId();
  const visible = useContext(ThreadMediaVisibleContext);
  const { attachment, store } = props;
  const isAudio = inlineFilePreviewKind(attachment) !== null;
  const audio = useHostMediaUri(store, isAudio ? attachment.hostPath : null, visible);
  const sharing = useRef<AbortController | null>(null);
  const [isSharing, setIsSharing] = useState(false);

  useFocusEffect(
    useCallback(() => {
      setIsSharing(false);
      return () => {
        sharing.current?.abort();
        sharing.current = null;
      };
    }, []),
  );

  const shareFile = () => {
    if (!store || sharing.current) return;
    const controller = new AbortController();
    sharing.current = controller;
    setIsSharing(true);
    const finish = (message: string | null) => {
      if (message !== null && !controller.signal.aborted) {
        Dialog.alert(gt("Could not open attachment"), message);
      }
      if (sharing.current === controller) {
        sharing.current = null;
        setIsSharing(false);
      }
    };
    void (async () => {
      try {
        const source = await resolveConversationImage(store, attachment.hostPath, true);
        if (controller.signal.aborted) return finish(null);
        await downloadAndShareAttachment({
          url: source.uri,
          attachment: {
            name: attachment.name,
            mimeType: attachment.mimeType ?? "application/octet-stream",
          },
          signal: controller.signal,
          sourceIdentifier,
        });
        finish(null);
      } catch (error) {
        finish(errorDisplayMessage(error) ?? gt("The attachment is unavailable."));
      }
    })();
  };
  const openFile = () =>
    props.onOpenFile({
      hostPath: attachment.hostPath,
      name: attachment.name,
      mimeType: attachment.mimeType,
    });

  if (isAudio && audio.uri !== null) {
    return (
      <PresentationSource identifier={sourceIdentifier}>
        <ThreadInlineFilePreview
          key={audio.uri}
          source={{
            kind: "document",
            name: attachment.name,
            ...(attachment.mimeType !== undefined && { mimeType: attachment.mimeType }),
            uri: audio.uri,
          }}
          onOpen={openFile}
          onPlaybackStart={props.onPlaybackStart}
          onLongPress={shareFile}
        />
      </PresentationSource>
    );
  }

  const fileTypeLabel = isPdfFile(attachment)
    ? "PDF"
    : (attachment.name.match(/\.([a-z0-9]{1,8})$/i)?.[1]?.toUpperCase() ??
      gt("File", { $context: "generic file type label" }));
  const disabled = store === null || isSharing;
  return (
    <PresentationSource
      identifier={sourceIdentifier}
      className="my-1"
      style={{ width: 280, maxWidth: "100%" }}
    >
      <View className="min-w-0 flex-row items-center overflow-hidden rounded-xl border border-border bg-card">
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Open {name}", { name: attachment.name })}
          accessibilityValue={{ text: fileTypeLabel }}
          accessibilityState={{ disabled, busy: isSharing }}
          disabled={disabled}
          className="min-w-0 flex-1 flex-row items-center gap-3 p-3 active:bg-subtle"
          onLongPress={shareFile}
          onPress={openFile}
        >
          <View className="h-12 w-10 shrink-0 items-center justify-center rounded-lg bg-subtle">
            {isSharing ? (
              <AppActivityIndicator size="small" />
            ) : (
              <PierreEntryIcon path={attachment.name} kind="file" size={26} />
            )}
          </View>
          <View className="min-w-0 flex-1 gap-1">
            <Text className="font-t3-medium text-sm text-foreground" numberOfLines={2}>
              {attachment.name}
            </Text>
            <Text className="text-xs text-foreground-muted" numberOfLines={1}>
              {fileTypeLabel}
            </Text>
          </View>
          <SymbolView
            name="chevron.right"
            size={12}
            tintColorClassName="accent-foreground-muted"
            type="monochrome"
          />
        </Pressable>
        {props.isStandalone ? (
          <Pressable
            accessibilityRole="button"
            accessibilityLabel={gt("Download {name}", { name: attachment.name })}
            accessibilityState={{ disabled, busy: isSharing }}
            disabled={disabled}
            className="mr-1 min-h-11 w-11 items-center justify-center rounded-lg active:bg-subtle disabled:opacity-40"
            onPress={shareFile}
          >
            <SymbolView name="arrow.down" size={16} tintColorClassName="accent-foreground-muted" />
          </Pressable>
        ) : null}
      </View>
    </PresentationSource>
  );
}
