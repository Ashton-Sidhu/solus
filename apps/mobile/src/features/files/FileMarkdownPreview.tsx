import { settle } from "@solus-mobile/lib/settle";
import { resolveMobileMarkdownMediaSource } from "../../lib/markdownMediaSource";
import { maskMarkdownFrontmatter } from "@solus-mobile/lib/shared/markdownFrontmatter";
import { useGT } from "gt-react-native";
import { useMemo, useState } from "react";
import { StackActions, useNavigation } from "@react-navigation/native";
import { View } from "react-native";
import { LegendList } from "@legendapp/list/react-native";
import {
  LARGE_MARKDOWN_CHUNK_MAX_CHARS,
  splitMarkdown,
  withMarkdownDefinitions,
} from "@solus-mobile/lib/shared/markdownChunks";
import { NativeScrollView } from "../../native/NativeScrollViewMarker";
import { RefreshControl } from "../../components/ui/RefreshControl";

import { tryOpenWebLink } from "../../lib/openExternalUrl";
import { resolveNativeMarkdownTypography } from "../../lib/appearancePreferences";
import { useUniwindTheme } from "../../lib/useUniwindTheme";
import {
  ThreadMarkdownImage,
  ThreadMarkdownImageView,
  ThreadMarkdownImageUnavailable,
} from "../threads/ThreadMarkdownImage";
import { ThreadMarkdownVideo } from "../threads/ThreadMarkdownVideo";
import { markdownFileEmbedLabel, resolveMarkdownMediaPreview } from "../../lib/markdownMedia";
import {
  normalizeNativeMarkdownUrl,
  resolveMarkdownLinkPresentation,
} from "../../lib/markdownLinks";
import { AppText as Text } from "../../components/ui/AppText";
import { VideoPreviewModal, type VideoPreviewSource } from "../../components/ui/VideoPreviewModal";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { useMarkdownImageSource } from "../../native/useMarkdownImageSource";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import {
  SelectableMarkdownText,
  type MarkdownImageRenderer,
  type NativeMarkdownTextStyle,
} from "../../native/SelectableMarkdownText";
import {
  fileRoutePathSegments,
  resolveMarkdownFileLinkPath,
  resolveWorkspaceFilePath,
} from "./filePath";
import { SourceFileSurface } from "./SourceFileSurface";

interface MarkdownPreviewStyles {
  readonly nativeTextStyle: NativeMarkdownTextStyle;
}

export function useMarkdownPreviewStyles(): MarkdownPreviewStyles {
  const { appearance, fontFamilies, monoFontFamily } = useAppearancePreferences();
  const nativeMarkdownTypography = resolveNativeMarkdownTypography(appearance.baseFontSize);
  const theme = useUniwindTheme();
  const body = theme["--color-md-body"];
  const strong = theme["--color-md-strong"];
  const link = theme["--color-md-link"];
  const blockquoteBorder = theme["--color-md-blockquote-border"];
  const codeBackground = theme["--color-md-code-bg"];
  const codeText = theme["--color-md-code-text"];
  const horizontalRule = theme["--color-md-hr"];
  const regularFontFamily = fontFamilies.regular;
  const boldFontFamily = fontFamilies.bold;

  return {
    nativeTextStyle: {
      color: body,
      strongColor: strong,
      mutedColor: body,
      linkColor: link,
      inlineCodeColor: codeText,
      codeColor: codeText,
      codeBackgroundColor: codeBackground,
      codeBlockBackgroundColor: codeBackground,
      fileTextColor: codeText,
      quoteMarkerColor: blockquoteBorder,
      dividerColor: horizontalRule,
      fontSize: nativeMarkdownTypography.fontSize,
      lineHeight: nativeMarkdownTypography.lineHeight,
      headingFontSizes: nativeMarkdownTypography.headingFontSizes,
      fontFamily: regularFontFamily,
      headingFontFamily: boldFontFamily,
      boldFontFamily,
      monoFontFamily,
    },
  };
}

export function FileMarkdownPreview(props: {
  readonly cwd: string;
  readonly captured?: boolean;
  readonly environmentId: string;
  readonly markdown: string;
  readonly relativePath: string;
  readonly threadId: string | null;
  readonly onRefresh?: () => Promise<void> | void;
}) {
  const navigation = useNavigation();
  const gt = useGT();
  const environmentId = props.environmentId;
  const threadId = props.threadId;
  const [isPullRefreshing, setIsPullRefreshing] = useState(false);
  const [expandedFile, setExpandedFile] = useState<FilePreviewSource | null>(null);
  const [expandedVideo, setExpandedVideo] = useState<VideoPreviewSource | null>(null);
  const handlePullToRefresh = async () => {
    if (!props.onRefresh) {
      return;
    }
    setIsPullRefreshing(true);
    await settle(async () => props.onRefresh?.());
    setIsPullRefreshing(false);
  };
  const markdownPath = resolveWorkspaceFilePath(props.cwd, props.relativePath);
  const markdownDirectory = markdownPath.slice(
    0,
    Math.max(markdownPath.lastIndexOf("/"), markdownPath.lastIndexOf("\\")) + 1,
  );
  const renderImage: MarkdownImageRenderer = (image) => {
    const media = resolveMobileMarkdownMediaSource(image.href, {
      threadId: threadId ?? undefined,
      workspaceRoot: markdownDirectory,
      imageEmbed: true,
    });
    const preview = resolveMarkdownMediaPreview(image.href, {
      environmentId,
      threadId: threadId ?? undefined,
      workspaceRoot: markdownDirectory,
      captured: props.captured,
      imageEmbed: true,
    });
    const fileLink = resolveMarkdownLinkPresentation(image.href);
    if (
      (preview && preview.kind !== "image" && preview.kind !== "video") ||
      (!props.captured && fileLink.kind === "file" && fileLink.line !== undefined)
    ) {
      const name =
        preview?.source.name ?? (fileLink.kind === "file" ? fileLink.label : gt("Open file"));
      return (
        <Text
          accessibilityRole="link"
          accessibilityLabel={gt("Open {name}", { name })}
          onPress={() => openMedia(image.href, true)}
          style={{ color: styles.nativeTextStyle.linkColor }}
        >
          {name}
        </Text>
      );
    }
    if (media?.access === "direct") {
      if (media.kind === "video") {
        return (
          <ThreadMarkdownVideo
            source={{
              type: "media",
              name: media.name,
              mimeType: media.mimeType,
              uri: normalizeNativeMarkdownUrl(media.uri),
              actionsSource: preview?.source.actionsSource,
            }}
            thumbnailVisible
          />
        );
      }
      return (
        <ThreadMarkdownImageView
          uri={normalizeNativeMarkdownUrl(media.uri)}
          sourceKey={media.uri}
          unavailable={false}
          alt={image.alt}
          format={media.mimeType === "image/svg+xml" ? "svg" : undefined}
          actionsSource={preview?.source.actionsSource}
          onPressPreview={setExpandedFile}
        />
      );
    }
    if (props.captured || media === null || media.access === "unavailable") {
      return <ThreadMarkdownImageUnavailable alt={image.alt} />;
    }
    if (media.kind === "video") {
      return preview?.kind === "video" ? (
        <ThreadMarkdownVideo source={preview.source} thumbnailVisible />
      ) : (
        <ThreadMarkdownImageUnavailable alt={image.alt} />
      );
    }
    return (
      <ThreadMarkdownImage
        environmentId={environmentId}
        resource={media.resource}
        alt={image.alt}
        srcFragment={media.srcFragment}
        actionsSource={preview?.source.actionsSource}
        onPressPreview={setExpandedFile}
      />
    );
  };
  const styles = useMarkdownPreviewStyles();
  const resolveImageSource = useMarkdownImageSource({
    environmentId,
    threadId,
    workspaceRoot: markdownDirectory,
    captured: props.captured,
  });
  const openMedia = (href: string, imageEmbed = false) => {
    const media = resolveMarkdownMediaPreview(href, {
      environmentId,
      threadId: threadId ?? undefined,
      workspaceRoot: markdownDirectory,
      captured: props.captured,
      imageEmbed,
    });
    if (!media || media.kind === "file") {
      const fileLink = resolveMarkdownLinkPresentation(href);
      if (props.captured || fileLink.kind !== "file") return false;
      const target = resolveMarkdownFileLinkPath(props.cwd, markdownDirectory, fileLink.path);
      if (target === null) return false;
      const params = {
        environmentId: String(props.environmentId),
        path: fileRoutePathSegments(target),
        ...(fileLink.line ? { line: String(fileLink.line) } : {}),
      };
      if (props.threadId) {
        navigation.navigate("ThreadFile", { ...params, threadId: String(props.threadId) });
      } else {
        navigation.dispatch(StackActions.push("NewTaskFile", { ...params, cwd: props.cwd }));
      }
      return true;
    }
    if (media.kind === "video") setExpandedVideo(media.source);
    else setExpandedFile(media.source);
    return true;
  };
  const onImagePress = (href: string) => {
    openMedia(href, true);
  };
  const onLinkPress = (href: string) => {
    if (!openMedia(href)) void tryOpenWebLink(href, "markdown-link");
  };

  const refreshControl = props.onRefresh ? (
    <RefreshControl refreshing={isPullRefreshing} onRefresh={() => void handlePullToRefresh()} />
  ) : undefined;
  const renderMarkdown = (markdown: string) => (
    <SelectableMarkdownText
      markdown={markdown}
      fileEmbedLabel={(href) =>
        markdownFileEmbedLabel(
          href,
          {
            environmentId,
            threadId: threadId ?? undefined,
            workspaceRoot: markdownDirectory,
            captured: props.captured,
          },
          false,
        )
      }
      onLinkPress={onLinkPress}
      renderImage={renderImage}
      resolveImageSource={resolveImageSource}
      onImagePress={onImagePress}
      textStyle={styles.nativeTextStyle}
    />
  );
  const modals = (
    <>
      <FilePreviewModal source={expandedFile} onRequestClose={() => setExpandedFile(null)} />
      <VideoPreviewModal source={expandedVideo} onRequestClose={() => setExpandedVideo(null)} />
    </>
  );
  const { chunks, definitions } = useMemo(
    () => splitMarkdown(maskMarkdownFrontmatter(props.markdown)),
    [props.markdown],
  );
  if (chunks.some((chunk) => chunk.text.length > LARGE_MARKDOWN_CHUNK_MAX_CHARS)) {
    return (
      <SourceFileSurface
        contents={props.markdown}
        path={props.relativePath}
        onRefresh={props.onRefresh}
      />
    );
  }
  return (
    <View className="flex-1 bg-sheet">
      <LegendList
        renderScrollComponent={NativeScrollView}
        contentInsetAdjustmentBehavior="automatic"
        refreshControl={refreshControl}
        data={chunks}
        keyExtractor={(_chunk, index) => String(index)}
        estimatedItemSize={
          (styles.nativeTextStyle.lineHeight *
            chunks.reduce((lines, chunk) => lines + chunk.lines, 0)) /
          chunks.length
        }
        recycleItems={false}
        contentContainerStyle={{ paddingHorizontal: 18, paddingVertical: 18 }}
        ItemSeparatorComponent={ChunkSeparator}
        renderItem={({ item }) => (
          <View className="mx-auto w-full max-w-[760px]">
            {renderMarkdown(withMarkdownDefinitions(item.text, definitions))}
          </View>
        )}
      />
      {modals}
    </View>
  );
}

function ChunkSeparator() {
  return <View className="h-5" />;
}
