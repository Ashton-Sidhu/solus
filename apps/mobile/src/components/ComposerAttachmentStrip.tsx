import { useGT } from "gt-react-native";
import { useState, useSyncExternalStore } from "react";
import {
  attachmentTransferProgress,
  subscribeAttachmentTransfers,
} from "@solus-mobile/features/conversation/lib/attachments";
import { FilePreviewGallery, useFilePreviewGallery } from "./ui/FilePreviewGallery";
import { composerImageGallery } from "../lib/composerImageGallery";
import { SymbolView } from "./ui/AppSymbol";
import { imageMimeType } from "@t3tools/shared/image";
import { videoMimeType } from "@t3tools/shared/video";
import { useAtomValue } from "@effect/atom-react";
import { AsyncResult, Atom } from "effect/reactivity";
import { Paths } from "expo-file-system";
import { Image, Pressable, ScrollView, View } from "react-native";
import Animated, { FadeOut, ReduceMotion } from "react-native-reanimated";

import { AppText as Text } from "./ui/AppText";
import { AppActivityIndicator } from "./ui/AppActivityIndicator";
import { MaterializedPreviewKey, materializedPreviewAtom } from "../lib/composerImagePreview";
import { PierreEntryIcon } from "./PierreEntryIcon";
import {
  isFileBackedComposerAttachment,
  type DraftComposerAttachment,
  type DraftComposerFileAttachment,
  type DraftComposerImageAttachment,
} from "../lib/composerImages";
import { resolveOwnedComposerAttachmentFileUri } from "../lib/composerAttachmentFiles";
import { loadedDraftImage, rememberDraftImage } from "../lib/sentImageHandoff";
import { VideoAttachmentTile } from "./VideoAttachmentTile";
import { type MediaActionsSource } from "../lib/mediaActionsSource";
import { PresentationSource } from "./ui/NativePresentation";
import type { FilePreviewSource } from "./ui/FilePreviewModal";
import { isPdfFile } from "../lib/filePreview";
import type { EnvironmentId } from "@t3tools/contracts";
import {
  retryComposerAttachmentUpload,
  useComposerAttachmentUploadState,
} from "../state/composer-attachment-uploads";

interface AnnotateImageAction {
  canEdit(attachment: DraftComposerAttachment): boolean;
  open(attachment: DraftComposerAttachment): void;
}

export interface ComposerAttachmentStripProps {
  readonly onRetryHostAttachment?: (attachmentId: string) => void;
  readonly environmentId?: EnvironmentId;
  readonly attachments: ReadonlyArray<DraftComposerAttachment>;
  readonly onRemove: (imageId: string) => void;
  readonly annotateImage?: AnnotateImageAction;
  readonly onPressPreview?: (source: FilePreviewSource) => void;
  readonly onPressVideo?: (
    attachment: DraftComposerFileAttachment,
    sourceIdentifier: string,
  ) => void;
  readonly onPressDocument?: (attachment: DraftComposerFileAttachment) => void;
  readonly imageSize?: number;
  readonly imageBorderRadius?: number;
  readonly removeButtonPlacement?: "overlay" | "gutter";
  /** Images still being prepared, shown as placeholders after the attachments. */
  readonly pendingImageCount?: number;
  /** The local files available for preview while preparation runs. */
  readonly pendingImageUris?: ReadonlyArray<string>;
}

type ComposerAttachmentThumbnailProps = {
  readonly onRetryHostAttachment?: (attachmentId: string) => void;
  readonly environmentId?: EnvironmentId;
  readonly attachment: DraftComposerAttachment;
  readonly size: number;
  readonly borderRadius: number;
  readonly compact?: boolean;
  readonly annotateImage?: AnnotateImageAction;
  readonly onPressPreview?: (source: FilePreviewSource) => void;
  readonly onPressVideo?: (
    attachment: DraftComposerFileAttachment,
    sourceIdentifier: string,
  ) => void;
  readonly onPressDocument?: (attachment: DraftComposerFileAttachment) => void;
};

const noTransferSubscription = () => () => {};
const TILE_PROGRESS_EXITING = FadeOut.duration(200).reduceMotion(ReduceMotion.System);

/**
 * Solus: a dimmed layer over a tile's image while it loads or uploads, with the upload percentage
 * when it is known. It fades out when the attachment is ready.
 */
function TileProgress(props: {
  readonly percent?: number;
  readonly compact?: boolean;
  readonly borderRadius: number;
}) {
  return (
    <Animated.View
      pointerEvents="none"
      exiting={TILE_PROGRESS_EXITING}
      className="absolute inset-0 items-center justify-center bg-black/40"
      style={{ borderRadius: props.borderRadius }}
    >
      {props.percent === undefined ? (
        <AppActivityIndicator color="#ffffff" size="small" />
      ) : (
        <Text className={`${props.compact ? "text-2xs" : "text-xs"} font-t3-bold text-white`}>
          {`${props.percent}%`}
        </Text>
      )}
    </Animated.View>
  );
}

export function PreparingComposerImage(props: {
  readonly uri?: string;
  readonly size: number;
  readonly radius: number;
  readonly gutter?: number;
}) {
  const gt = useGT();
  const style = { width: props.size, height: props.size, borderRadius: props.radius };
  return (
    <View
      accessibilityLabel={gt("Preparing image")}
      className="items-center justify-center bg-subtle"
      style={{ ...style, marginTop: props.gutter }}
    >
      {props.uri ? (
        <>
          <Image source={{ uri: props.uri }} style={style} resizeMode="cover" />
          <TileProgress borderRadius={props.radius} />
        </>
      ) : <AppActivityIndicator />}
    </View>
  );
}

export function ComposerAttachmentThumbnail(props: ComposerAttachmentThumbnailProps) {
  const gt = useGT();
  const upload = useComposerAttachmentUploadState(props.environmentId, props.attachment.id);
  const failure = props.attachment.uploadFailure ?? (upload?.status === "failed" ? upload.reason : undefined);
  const retry = () => {
    if (props.attachment.uploadFailure !== undefined) props.onRetryHostAttachment?.(props.attachment.id);
    else if (props.environmentId) retryComposerAttachmentUpload(props.environmentId, props.attachment.id);
  };
  const hostUploading = props.attachment.uploading === true;
  const hostProgress = useSyncExternalStore(
    hostUploading ? subscribeAttachmentTransfers : noTransferSubscription,
    () => hostUploading && props.environmentId
      ? attachmentTransferProgress(props.environmentId, props.attachment.id)
      : undefined,
    () => undefined,
  );
  const progress = hostProgress ?? (upload?.status === "uploading" ? upload.progress : undefined);
  const percent = progress === undefined ? undefined : Math.floor(progress * 100);
  const isUploading =
    failure === undefined && (hostUploading || (upload !== undefined && upload.status !== "ready"));
  const annotateImage = isUploading || failure ? undefined : props.annotateImage;
  return (
    <View style={{ width: props.size, height: props.size }}>
      <ComposerAttachmentContent {...props} annotateImage={annotateImage} showsProgress={isUploading} />
      {annotateImage?.canEdit(props.attachment) && !props.compact ? (
        <Pressable accessibilityRole="button" accessibilityLabel={gt("Annotate {name}", { name: props.attachment.name })}
          hitSlop={8} onPress={() => annotateImage.open(props.attachment)}
          className="absolute bottom-1 left-1 size-6 items-center justify-center rounded-full bg-black/70">
          <SymbolView name="pencil" size={13} tintColor="#ffffff" />
        </Pressable>
      ) : null}
      {failure !== undefined ? (
        <View
          pointerEvents="none"
          className="absolute inset-0 border-2 border-danger-foreground"
          style={{ borderRadius: props.borderRadius }}
        />
      ) : null}
      {isUploading ? (
        <View
          accessible
          accessibilityRole="text"
          accessibilityLabel={
            percent === undefined
              ? gt("Uploading {name}", { name: props.attachment.name })
              : gt("Uploading {name}, {percent}%", { name: props.attachment.name, percent: percent })
          }
          pointerEvents="none"
          className="absolute inset-0"
        >
          <TileProgress percent={percent} compact={props.compact} borderRadius={props.borderRadius} />
        </View>
      ) : null}
      {failure !== undefined ? (
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Retry uploading {name}", { name: props.attachment.name })}
          accessibilityHint={failure}
          disabled={props.attachment.uploadFailure !== undefined && !props.onRetryHostAttachment}
          onPress={retry}
          className="absolute bottom-0.5 left-0.5 flex-row items-center gap-0.5 rounded-full bg-black/70 px-1 py-0.5"
        >
          <SymbolView
            name="arrow.clockwise"
            size={props.compact ? 8 : 10}
            tintColor="#ffffff"
            type="monochrome"
          />
          {!props.compact ? <Text className="text-2xs text-white">{gt("Retry")}</Text> : null}
        </Pressable>
      ) : null}
    </View>
  );
}

/** Fabric re-parses URLs each layout; large data URLs can stall and abort commits. */
const INLINE_PREVIEW_FALLBACK_MAX_CHARS = 256_000;

const noMaterializedPreview = Atom.make(AsyncResult.initial<string | null>()).pipe(
  Atom.withLabel("composer-image-preview:none"),
);

function useComposerImagePreviewUri(attachment: DraftComposerImageAttachment): string | null {
  const { fileUri, previewUri } = attachment;
  const inlinePreview = fileUri === undefined && previewUri.startsWith("data:");
  const materialized = useAtomValue(
    inlinePreview
      ? materializedPreviewAtom(new MaterializedPreviewKey(attachment))
      : noMaterializedPreview,
  );
  if (fileUri !== undefined) {
    // Reinstalls move the app container, so a stored file URI may point at the old one.
    const owned = resolveOwnedComposerAttachmentFileUri(fileUri, Paths.document.uri);
    if (owned !== null) return owned;
    return previewUri.startsWith("data:") ? fileUri : previewUri;
  }
  if (inlinePreview) {
    if (!AsyncResult.isSuccess(materialized)) return null;
    return (
      materialized.value ??
      (previewUri.length <= INLINE_PREVIEW_FALLBACK_MAX_CHARS ? previewUri : null)
    );
  }
  return previewUri;
}

function ComposerImageAttachment(
  props: ComposerAttachmentThumbnailProps & {
    readonly attachment: DraftComposerImageAttachment;
    readonly showsProgress: boolean;
    readonly originalAttachment: DraftComposerAttachment;
  },
) {
  const gt = useGT();
  const { attachment } = props;
  const withGallery = useFilePreviewGallery();
  const style = { width: props.size, height: props.size, borderRadius: props.borderRadius };
  const previewUri = useComposerImagePreviewUri(attachment);
  // Solus: a pasted image's tile takes over from its placeholder, so it keeps the spinner until the
  // image is decoded rather than showing an empty tile for those frames. An image that already
  // loaded once, as when the composer switches to its compact row, shows no spinner.
  const [settledUri, setSettledUri] = useState<string | null>(null);
  const loading =
    previewUri !== null &&
    settledUri !== previewUri &&
    loadedDraftImage(attachment.id)?.uri !== previewUri;
  const sourceIdentifier = `draft-image:${attachment.id}`;
  const annotate = props.annotateImage?.canEdit(props.originalAttachment)
    ? () => props.annotateImage?.open(props.originalAttachment)
    : undefined;
  return (
    <PresentationSource identifier={sourceIdentifier}>
      <Pressable
        accessibilityRole="imagebutton"
        accessibilityLabel={gt("Open {name}", { name: attachment.name })}
        disabled={!props.onPressPreview}
        onLongPress={annotate}
        accessibilityActions={annotate ? [{ name: "annotate", label: gt("Annotate") }] : undefined}
        onAccessibilityAction={(event) => {
          if (event.nativeEvent.actionName === "annotate") annotate?.();
        }}
        onPress={() =>
          props.onPressPreview?.(
            withGallery(
              isFileBackedComposerAttachment(attachment)
                ? { kind: "image", attachment, name: attachment.name, sourceIdentifier }
                : {
                    kind: "image",
                    uri: attachment.dataUrl ?? attachment.previewUri,
                    name: attachment.name,
                    sourceIdentifier,
                  },
            ),
          )
        }
      >
        <Image
          source={previewUri === null ? undefined : { uri: previewUri }}
          style={style}
          className="bg-subtle"
          resizeMode="cover"
          onLoad={({ nativeEvent: { source } }) => {
            if (previewUri !== null)
              rememberDraftImage(attachment.id, {
                uri: previewUri,
                width: source.width,
                height: source.height,
              });
          }}
          onLoadEnd={() => setSettledUri(previewUri)}
        />
        {loading && !props.showsProgress ? (
          <TileProgress compact={props.compact} borderRadius={props.borderRadius} />
        ) : null}
      </Pressable>
    </PresentationSource>
  );
}

function ComposerAttachmentContent(
  props: ComposerAttachmentThumbnailProps & { readonly showsProgress: boolean },
) {
  const { attachment } = props;
  // The document picker types every pick as a plain file, so a picture arrives here as one.
  if (attachment.type === "image" || imageMimeType(attachment) !== null) {
    const { source: _droppedSource, ...rest } = attachment;
    return (
      <ComposerImageAttachment
        {...props}
        originalAttachment={attachment}
        attachment={
          attachment.type === "image"
            ? attachment
            : { ...rest, type: "image", previewUri: attachment.fileUri }
        }
      />
    );
  }
  if (videoMimeType(attachment) !== null) {
    return <ComposerVideoAttachment {...props} attachment={attachment} />;
  }
  return <ComposerFileAttachment {...props} attachment={attachment} />;
}

function ComposerFileAttachment(
  props: ComposerAttachmentThumbnailProps & { readonly attachment: DraftComposerFileAttachment },
) {
  const gt = useGT();
  const { attachment } = props;
  const style = { width: props.size, height: props.size, borderRadius: props.borderRadius };
  const canPreview = isPdfFile(attachment) && props.onPressPreview !== undefined;
  const sourceIdentifier = `draft-file:${attachment.id}`;
  const onPressDocument = props.onPressDocument;
  const upload = useComposerAttachmentUploadState(props.environmentId, attachment.id);
  const showsUploadBadge = upload !== undefined && upload.status !== "ready";
  return (
    <>
      <PresentationSource identifier={sourceIdentifier}>
        <Pressable
          accessibilityRole="button"
          accessibilityLabel={gt("Open {name}", { name: attachment.name })}
          disabled={!canPreview && onPressDocument === undefined}
          onPress={() =>
            canPreview
              ? props.onPressPreview?.({
                  kind: "pdf",
                  name: attachment.name,
                  attachment,
                  sourceIdentifier,
                })
              : onPressDocument?.(attachment)
          }
          className={
            props.compact
              ? "items-center justify-center bg-subtle"
              : `items-center justify-center gap-1 bg-subtle px-2${showsUploadBadge ? " pb-4" : ""}`
          }
          style={style}
        >
          <PierreEntryIcon path={attachment.name} kind="file" size={props.compact ? 15 : 22} />
          {!props.compact ? (
            <Text className="w-full text-center text-2xs text-foreground" numberOfLines={1}>
              {attachment.name}
            </Text>
          ) : null}
        </Pressable>
      </PresentationSource>
    </>
  );
}

function ComposerVideoAttachment(props: {
  readonly attachment: DraftComposerFileAttachment;
  readonly size: number;
  readonly borderRadius: number;
  readonly compact?: boolean;
  readonly onPressVideo?: (
    attachment: DraftComposerFileAttachment,
    sourceIdentifier: string,
  ) => void;
}) {
  const { attachment } = props;
  const sourceIdentifier = `draft:${attachment.id}`;
  const style = { width: props.size, height: props.size, borderRadius: props.borderRadius };
  const actionsSource: MediaActionsSource = {
    name: attachment.name,
    mimeType: videoMimeType(attachment) ?? attachment.mimeType,
    sourceIdentifier,
    attachment,
  };

  return (
    <VideoAttachmentTile
      name={attachment.name}
      sourceIdentifier={sourceIdentifier}
      thumbnailSource={attachment}
      compact={props.compact}
      disabled={props.onPressVideo === undefined}
      onPress={() => props.onPressVideo?.(attachment, sourceIdentifier)}
      actionsSource={actionsSource}
      style={style}
    />
  );
}

export function ComposerAttachmentStrip(props: ComposerAttachmentStripProps) {
  const gt = useGT();
  const gallery = composerImageGallery(props.attachments);
  const size = props.imageSize ?? 72;
  const radius = props.imageBorderRadius ?? 16;
  const removeButtonPlacement = props.removeButtonPlacement ?? "overlay";
  const removeButtonGutter = removeButtonPlacement === "gutter" ? 10 : 0;

  const pendingImageCount = props.pendingImageCount ?? 0;
  if (props.attachments.length === 0 && pendingImageCount === 0) {
    return null;
  }

  return (
    <FilePreviewGallery value={gallery}>
      <ScrollView
        horizontal
        showsHorizontalScrollIndicator={false}
        keyboardShouldPersistTaps="always"
        className="grow-0"
      >
        <View className="flex-row gap-2.5">
          {props.attachments.map((attachment) => (
            <View
              key={attachment.id}
              className="relative"
              style={{
                paddingTop: removeButtonGutter,
                paddingRight: removeButtonGutter,
              }}
            >
              <ComposerAttachmentThumbnail
                environmentId={props.environmentId}
                attachment={attachment}
                size={size}
                borderRadius={radius}
                annotateImage={props.annotateImage}
                onPressPreview={props.onPressPreview}
                onPressVideo={props.onPressVideo}
                onPressDocument={attachment.uploadFailure === undefined ? props.onPressDocument : undefined}
                onRetryHostAttachment={props.onRetryHostAttachment}
              />
              <Pressable
                accessibilityRole="button"
                accessibilityLabel={gt("Remove {name}", { name: attachment.name })}
                className="absolute h-[22px] w-[22px] items-center justify-center rounded-[11px] bg-black/55"
                style={{
                  top: removeButtonPlacement === "gutter" ? 0 : 4,
                  right: removeButtonPlacement === "gutter" ? 0 : 4,
                }}
                hitSlop={6}
                onPress={() => props.onRemove(attachment.id)}
              >
                <SymbolView
                  name="xmark"
                  size={9}
                  tintColor="#ffffff"
                  type="monochrome"
                  weight="bold"
                />
              </Pressable>
            </View>
          ))}
          {Array.from({ length: pendingImageCount }, (_, index) => (
            <PreparingComposerImage
              key={index}
              uri={props.pendingImageUris?.[index]}
              size={size}
              radius={radius}
              gutter={removeButtonGutter}
            />
          ))}
        </View>
      </ScrollView>
    </FilePreviewGallery>
  );
}
