import type { AssetResource } from "@solus-mobile/lib/client/contracts/assets";
import { Image } from "expo-image";
import { T, useGT } from "gt-react-native";
import { createContext, useContext, useEffect, useId, useState } from "react";
import { fetch } from "expo/fetch";
import { parse, SvgAst, type JsxAST } from "react-native-svg";
import { Pressable, StyleSheet, View, type ViewStyle } from "react-native";

import type { ReplyImageSize } from "@solus/contracts/session-history";
import { AppActivityIndicator } from "../../components/ui/AppActivityIndicator";
import { useFilePreviewGallery } from "../../components/ui/FilePreviewGallery";
import { AppText as Text } from "../../components/ui/AppText";
import type { FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { MediaActionsMenu } from "../../components/MediaActionsMenu";
import { PresentationSource } from "../../components/ui/NativePresentation";
import { useMediaActions } from "../media/useMediaActions";
import type { MediaActionsSource } from "../../lib/mediaActionsSource";
import { useAssetUrlState } from "@solus-mobile/app/use-asset-url";
import { solus } from "../../runtime";
import { WorkspaceMutationIdContext } from "./workspaceMutationIdContext";
import { ZoomableImagePressable } from "./ZoomableImagePressable";
import { assetImageCacheKey } from "../../lib/assetImageSource";
import { filePreviewSourceIdentifier } from "../../lib/filePreviewGallery";
import {
  decodeDataUriComponent,
  INLINE_SVG_DATA_URL,
  SVG_BASE64_MARKER,
} from "../../lib/svgDataUrl";
import {
  MARKDOWN_IMAGE_MAX_WIDTH,
  type MarkdownImageDisplaySize,
  replyImageSize,
  resolveMarkdownImageDisplaySize,
  resolveSvgImageSize,
} from "./markdownImageSize";

export const MarkdownImageAvailableWidthContext = createContext(0);
export const MarkdownReplyImageSizesContext = createContext<
  ReadonlyArray<ReplyImageSize> | undefined
>(undefined);

type ImageSize = { readonly width: number; readonly height: number };

async function readSvgXml(uri: string, signal: AbortSignal): Promise<string> {
  if (INLINE_SVG_DATA_URL.test(uri)) {
    const comma = uri.indexOf(",");
    const content = uri.slice(comma + 1);
    if (!SVG_BASE64_MARKER.test(uri.slice(0, comma))) return decodeDataUriComponent(content);
    const base64 = decodeURIComponent(content.split("#", 1)[0]!);
    return new TextDecoder().decode(
      Uint8Array.from(atob(base64), (character) => character.charCodeAt(0)),
    );
  }
  const response = await fetch(uri, { signal });
  if (!response.ok && !(response.status === 0 && uri.startsWith("file://")))
    throw new Error(`SVG request failed: ${response.status}`);
  return response.text();
}

type SvgDocument = { readonly ast: JsxAST; readonly size: ImageSize | null };


const SVG_CACHE_LIMIT = 32;
const parsedSvgDocuments = new Map<string, SvgDocument>();

function rememberSvgDocument(uri: string, document: SvgDocument) {
  parsedSvgDocuments.delete(uri);
  parsedSvgDocuments.set(uri, document);
  if (parsedSvgDocuments.size > SVG_CACHE_LIMIT) {
    const oldest = parsedSvgDocuments.keys().next().value;
    if (oldest !== undefined) parsedSvgDocuments.delete(oldest);
  }
}

interface SvgRead {
  readonly uri: string;
  readonly document: SvgDocument | null;
  readonly failed: boolean;
}

function useSvgDocument(uri: string | null): { readonly document: SvgDocument | null; readonly failed: boolean } {
  const [read, setRead] = useState<SvgRead | null>(null);
  const cached = uri === null ? undefined : parsedSvgDocuments.get(uri);
  useEffect(() => {
    if (uri === null || parsedSvgDocuments.has(uri)) return;
    const request = new AbortController();
    readSvgXml(uri, request.signal)
      .then((xml) => {
        request.signal.throwIfAborted();
        const ast = parse(xml);
        if (!ast) throw new Error("SVG has no root element");
        const document = { ast, size: resolveSvgImageSize(ast.props) };
        rememberSvgDocument(uri, document);
        setRead({ uri, document, failed: false });
      })
      .catch(() => {
        if (!request.signal.aborted) setRead({ uri, document: null, failed: true });
      });
    return () => request.abort();
  }, [uri]);
  if (cached) return { document: cached, failed: false };
  return read !== null && read.uri === uri ? read : { document: null, failed: false };
}

export function ThreadMarkdownImageView(props: {
  readonly uri: string | null;
  readonly sourceKey: string;
  readonly sourceIdentifier?: string;
  readonly cacheKey?: string | undefined;
  readonly unavailable: boolean;
  readonly unavailableDetail?: string | undefined;
  readonly alt: string | null;
  readonly keepInitialFrame?: boolean;
  readonly knownSize?: { readonly width: number; readonly height: number } | undefined;
  readonly replySrc?: string;
  readonly format?: "svg";
  readonly actionsSource?: MediaActionsSource;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const withGallery = useFilePreviewGallery();
  const localSourceIdentifier = useId();
  const sourceIdentifier = props.sourceIdentifier ?? localSourceIdentifier;
  const mediaActions = useMediaActions(props.actionsSource);
  const contextWidth = useContext(MarkdownImageAvailableWidthContext);
  const replySizes = useContext(MarkdownReplyImageSizesContext);
  const [measuredWidth, setMeasuredWidth] = useState(0);
  const availableWidth =
    measuredWidth > 0 && contextWidth > 0
      ? Math.min(contextWidth, measuredWidth)
      : contextWidth || measuredWidth;
  const svg = useSvgDocument(props.format === "svg" ? props.uri : null);
  const svgDocument = svg.document;
  const [decoded, setDecoded] = useState<{ sourceKey: string; size: ImageSize } | null>(null);
  const decodedSize =
    svgDocument?.size ?? (decoded?.sourceKey === props.sourceKey ? decoded.size : null);
  const [failure, setFailure] = useState({ uri: props.uri, failed: false });
  if (failure.uri !== props.uri) setFailure({ uri: props.uri, failed: false });

  const [initialSize] = useState(
    () =>
      props.knownSize ??
      (props.replySrc === undefined ? undefined : replyImageSize(replySizes, props.replySrc)),
  );
  const sourceSize = props.keepInitialFrame
    ? initialSize ?? props.knownSize ?? null
    : decodedSize ?? props.knownSize ?? null;
  const displaySize: MarkdownImageDisplaySize | null =
    sourceSize === null || availableWidth <= 0
      ? null
      : resolveMarkdownImageDisplaySize({
          sourceWidth: sourceSize.width,
          sourceHeight: sourceSize.height,
          availableWidth,
        });
  const failed =
    props.unavailable ||
    (props.uri !== null && failure.uri === props.uri && failure.failed) ||
    svg.failed;
  const placeholderWidth: ViewStyle["width"] =
    availableWidth > 0 ? Math.min(availableWidth, MARKDOWN_IMAGE_MAX_WIDTH) : "100%";
  const frameStyle: ViewStyle = displaySize ?? { width: placeholderWidth, aspectRatio: 16 / 9 };

  return (
    <View
      onLayout={(event) => setMeasuredWidth(event.nativeEvent.layout.width)}
      style={{ alignSelf: "stretch", gap: 6 }}
    >
      {props.uri === null || failed ? (
        <MediaActionsMenu media={mediaActions}>
          <Pressable
            accessibilityRole="imagebutton"
            accessibilityLabel={props.alt ?? gt("Markdown image")}
            accessibilityHint={
              mediaActions.actions.length > 0 ? gt("Touch and hold for media actions") : undefined
            }
            className="items-center justify-center rounded-[10px] bg-md-code-bg"
            style={frameStyle}
          >
            {failed ? (
              <Text className="px-3 text-center text-xs text-foreground-muted">
                {props.unavailableDetail
                  ? gt("Image unavailable. {detail}", { detail: props.unavailableDetail })
                  : gt("Image unavailable")}
              </Text>
            ) : (
              <AppActivityIndicator />
            )}
          </Pressable>
        </MediaActionsMenu>
      ) : (
        <PresentationSource identifier={sourceIdentifier} style={{ alignSelf: "flex-start" }}>
          <MediaActionsMenu media={mediaActions}>
            <ZoomableImagePressable
              key={props.sourceKey}
              accessibilityRole="imagebutton"
              accessibilityLabel={props.alt ?? gt("Markdown image")}
              accessibilityHint={
                mediaActions.actions.length > 0 ? gt("Touch and hold for media actions") : undefined
              }
              onPress={() =>
                props.onPressPreview(
                  withGallery({
                    kind: "image",
                    uri: props.uri!,
                    name: props.actionsSource?.name ?? props.alt ?? gt("Image"),
                    sourceIdentifier,
                    actionsSource: props.actionsSource,
                  }),
                )
              }
              className="overflow-hidden rounded-[10px] bg-md-code-bg"
              style={{ alignSelf: "flex-start", ...frameStyle }}
            >
              {props.format === "svg" ? (
                <ThreadMarkdownSvg ast={svgDocument?.ast ?? null} />
              ) : (
                <ThreadMarkdownImageRequest
                  uri={props.uri}
                  cacheKey={props.cacheKey}
                  onLoad={(size) => {
                    if (props.keepInitialFrame) return;
                    setDecoded((current) =>
                      current?.sourceKey === props.sourceKey
                        ? current
                        : { sourceKey: props.sourceKey, size },
                    );
                  }}
                  onError={() => setFailure({ uri: props.uri, failed: true })}
                />
              )}
            </ZoomableImagePressable>
          </MediaActionsMenu>
        </PresentationSource>
      )}
      {props.alt ? (
        <Text selectable className="text-xs text-foreground-muted">
          {props.alt}
        </Text>
      ) : null}
    </View>
  );
}

function ThreadMarkdownImageRequest(props: {
  readonly uri: string;
  readonly cacheKey: string | undefined;
  readonly onLoad: (sourceSize: ImageSize) => void;
  readonly onError: () => void;
}) {
  const [loaded, setLoaded] = useState(false);

  return (
    <>
      {loaded ? null : <ThreadMarkdownImageLoading />}
      <Image
        source={{ uri: props.uri, cacheKey: props.cacheKey }}
        contentFit="contain"
        cachePolicy="memory-disk"
        accessible={false}
        onLoad={(event) => {
          setLoaded(true);
          props.onLoad(event.source);
        }}
        onError={props.onError}
        style={{ width: "100%", height: "100%" }}
      />
    </>
  );
}

function ThreadMarkdownImageLoading() {
  return (
    <View
      pointerEvents="none"
      style={[StyleSheet.absoluteFill, { alignItems: "center", justifyContent: "center" }]}
    >
      <Text className="text-xs text-foreground-muted">
        <T>Loading image…</T>
      </Text>
    </View>
  );
}

function ThreadMarkdownSvg(props: { readonly ast: JsxAST | null }) {
  return props.ast === null ? (
    <ThreadMarkdownImageLoading />
  ) : (
    <SvgAst ast={props.ast} override={{ width: "100%", height: "100%", accessible: false }} />
  );
}

export function ThreadMarkdownImage(props: {
  readonly environmentId: string;
  readonly resource: Extract<
    AssetResource,
    { readonly _tag: "attachment" | "media-file" | "draft-workspace-file" | "tool-output-image" }
  >;
  readonly alt: string | null;
  readonly replySrc?: string;
  readonly srcFragment?: string;
  readonly actionsSource?: MediaActionsSource;
  readonly onPressPreview: (source: FilePreviewSource) => void;
}) {
  const gt = useGT();
  const withGallery = useFilePreviewGallery();
  const workspaceMutationId = useContext(WorkspaceMutationIdContext);
  const assetUrl = useAssetUrlState(
    solus.assetUrls,
    props.environmentId,
    props.resource,
    props.resource._tag === "media-file" ? workspaceMutationId : undefined,
  );
  const resourceKey =
    props.resource._tag === "attachment"
      ? `attachment:${props.resource.attachmentId}`
      : props.resource._tag === "tool-output-image"
        ? `tool-output:${props.resource.itemId}:${props.resource.index}`
        : `workspace:${props.resource.path}`;
  return (
    <ThreadMarkdownImageView
      key={resourceKey}
      keepInitialFrame
      uri={assetUrl._tag === "Success" ? assetUrl.url + (props.srcFragment ?? "") : null}
      cacheKey={
        assetUrl._tag === "Success"
          ? assetImageCacheKey(props.environmentId, props.resource, assetUrl.revision)
          : undefined
      }
      sourceKey={resourceKey}
      sourceIdentifier={filePreviewSourceIdentifier({
        kind: "image",
        environmentId: props.environmentId,
        resource: props.resource,
      })}
      unavailable={assetUrl._tag === "Failure"}
      unavailableDetail={
        assetUrl._tag === "Failure" && assetUrl.reason === "missing-file-access"
          ? gt("This connection cannot read host files. Pair again with a new link to view it.")
          : undefined
      }
      knownSize={assetUrl._tag === "Success" ? assetUrl.imageDimensions : undefined}
      replySrc={props.replySrc}
      format={
        (props.resource._tag === "media-file" || props.resource._tag === "draft-workspace-file") &&
        /\.svg$/i.test(props.resource.path)
          ? "svg"
          : undefined
      }
      alt={props.alt}
      actionsSource={props.actionsSource}
      onPressPreview={(source) => {
        const { uri: _uri, ...rest } = source as FilePreviewSource & { uri?: string };
        props.onPressPreview(
          withGallery({
            ...rest,
            gallery: undefined,
            environmentId: props.environmentId,
            resource: props.resource,
            ...(props.srcFragment === undefined ? {} : { srcFragment: props.srcFragment }),
          }),
        );
      }}
    />
  );
}

export function ThreadMarkdownImageUnavailable(props: { readonly alt: string | null }) {
  return (
    <ThreadMarkdownImageView
      uri={null}
      sourceKey="unavailable"
      unavailable
      alt={props.alt}
      onPressPreview={() => undefined}
    />
  );
}
