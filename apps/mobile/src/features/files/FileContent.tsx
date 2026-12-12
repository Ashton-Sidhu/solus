import type { SourceRange } from "@solus/client-core/source-excerpt";
import { useSafeAreaInsets } from "react-native-safe-area-context";
import { ControlPill } from "../../components/ui/ControlPill";
import { useNavigation, usePreventRemove } from "@react-navigation/native";
import { filePreviewDelimiter, parseDelimitedPreview } from "@solus-mobile/lib/shared/delimitedPreview";
import {
  filePreviewKind,
  isWorkspaceBrowserPreviewPath,
} from "@solus-mobile/lib/shared/filePreview";
import { isWorkspaceImagePreviewPath } from "@solus-mobile/lib/shared/mediaPreview";
import { useGT } from "gt-react-native";
import { type ComponentProps, useId, useMemo, useState } from "react";
import { Platform, View } from "react-native";

import { useContentTopInset } from "../../components/ui/useBarInset";
import { type MediaActionsSource } from "../../lib/mediaActionsSource";
import type { MediaVideoPreviewSource } from "../../lib/videoPreviewSource";
import { AudioFilePreview } from "./AudioFilePreview";
import { DelimitedFilePreview } from "./DelimitedFilePreview";
import { FileMarkdownPreview } from "./FileMarkdownPreview";
import { FilePreviewLoading, FilePreviewNotice } from "./FilePreviewFeedback";
import { SourceFileSurface } from "./SourceFileSurface";
import { WorkspaceFileImagePreview } from "./WorkspaceFileImagePreview";
import { WorkspaceFilePreviewError } from "./WorkspaceFilePreviewError";
import { WorkspaceFileVideoPreview } from "./WorkspaceFileVideoPreview";
import { WorkspaceFileWebPreview } from "./WorkspaceFileWebPreview";
import {
  basename,
  isAudioPreviewFile,
  isMarkdownPreviewFile,
  isSvgImagePreviewFile,
  isVideoPreviewFile,
} from "./filePath";

export type FileViewMode = "preview" | "source";

function FileSourceSurface(props: ComponentProps<typeof SourceFileSurface> & {
  readonly onQuote?: (range: SourceRange) => void;
}) {
  const gt = useGT();
  const insets = useSafeAreaInsets();
  const [picked, setPicked] = useState<{ contents: string; anchor: number; end?: number } | null>(null);
  const pick = props.onQuote && !props.selectable && picked?.contents === props.contents ? picked : null;
  const range = pick && {
    startLine: Math.min(pick.anchor, pick.end ?? pick.anchor),
    endLine: Math.max(pick.anchor, pick.end ?? pick.anchor),
  };
  const navigation = useNavigation();
  const [selection, setSelection] = useState<{
    readonly line: number;
    readonly active: boolean;
  } | null>(null);
  usePreventRemove(selection?.active === true, ({ data }) => {
    setSelection((value) => value && { ...value, active: false });
    if (data.action.type !== "GO_BACK" && data.action.type !== "POP") {
      navigation.dispatch(data.action);
    }
  });
  return (
    <>
      <SourceFileSurface
        {...props}
        initialLine={selection?.line ?? props.initialLine}
        selectable={props.selectable === true || selection?.active === true}
        range={range}
        onPressLine={props.onQuote ? (line) => {
          setPicked(pick && pick.end === undefined
            ? { ...pick, end: line }
            : { contents: props.contents, anchor: line });
        } : undefined}
        onLongPressLine={Platform.OS === "android" ? (line) => {
          setPicked(null);
          setSelection({ line, active: true });
        } : undefined}
      />
      {range && props.onQuote ? (
        <View className="flex-row items-center justify-end gap-2 border-t border-border bg-sheet px-3 pt-2"
          style={{ paddingBottom: insets.bottom + 8 }}>
          <ControlPill variant="pill" label={gt("Cancel")} onPress={() => setPicked(null)} />
          <ControlPill variant="primary" label={gt("Quote {lines}", {
            lines: range.startLine === range.endLine ? `L${range.startLine}` : `L${range.startLine}–L${range.endLine}`,
          })} onPress={() => props.onQuote?.(range)} />
        </View>
      ) : null}
    </>
  );
}

export function FileContent(props: {
  readonly activeMode: FileViewMode;
  readonly cwd: string;
  readonly environmentId: string;
  readonly previewUri: string | null;
  readonly previewFailed: boolean;
  readonly onRetryPreview: () => void;
  readonly videoSource: MediaVideoPreviewSource | null;
  readonly mediaSource?: MediaActionsSource;
  readonly resolveVideoUri: () => Promise<string | null>;
  readonly fileContents: string | null;
  readonly relativePath: string;
  readonly threadId: string | null;
  readonly initialLine: number | null;
  readonly truncated: boolean;
  readonly paged?: boolean;
  readonly selectable: boolean;
  readonly onQuote?: (range: SourceRange) => void;
  readonly onRefresh?: () => Promise<void> | void;
}) {
  const gt = useGT();
  const thumbnailInstanceId = useId();
  const barOverlap = useContentTopInset();
  const reservedHeaderInset = props.truncated ? barOverlap : 0;
  const isMarkdown = isMarkdownPreviewFile(props.relativePath);
  const delimiter = filePreviewDelimiter({ name: props.relativePath });
  const isBrowserFile = isWorkspaceBrowserPreviewPath(props.relativePath);
  const isImageFile = isWorkspaceImagePreviewPath(props.relativePath);
  const isVideoFile = isVideoPreviewFile(props.relativePath);
  const isAudioFile = isAudioPreviewFile(props.relativePath);
  const needsAssetUrl =
    isVideoFile ||
    isAudioFile ||
    (props.activeMode === "preview" && (isImageFile || isBrowserFile));
  const { fileContents, truncated, paged } = props;
  const showsTable = props.activeMode === "preview" && delimiter !== null;
  const table = useMemo(
    () =>
      showsTable && fileContents !== null && delimiter !== null
        ? parseDelimitedPreview(fileContents, delimiter, { inputComplete: !truncated && !paged })
        : null,
    [showsTable, fileContents, delimiter, truncated, paged],
  );

  if (needsAssetUrl && props.previewFailed) {
    return <WorkspaceFilePreviewError onRetry={props.onRetryPreview} />;
  }

  if (isVideoFile) {
    return (
      <WorkspaceFileVideoPreview
        name={basename(props.relativePath)}
        thumbnailKey={`workspace-video:${thumbnailInstanceId}`}
        uri={props.previewUri}
        source={props.videoSource}
        resolvePlaybackUri={props.resolveVideoUri}
      />
    );
  }

  if (isAudioFile) {
    return props.previewUri === null ? (
      <FilePreviewLoading message={gt("Loading file...")} />
    ) : (
      <AudioFilePreview uri={props.previewUri} onRetry={props.onRetryPreview} />
    );
  }

  if (props.activeMode === "preview" && isImageFile) {
    if (isSvgImagePreviewFile(props.relativePath)) {
      return <WorkspaceFileWebPreview uri={props.previewUri} />;
    }
    return (
      <WorkspaceFileImagePreview
        accessibilityLabel={basename(props.relativePath)}
        uri={props.previewUri}
        actionsSource={props.mediaSource}
      />
    );
  }

  if (props.activeMode === "preview" && isBrowserFile) {
    return (
      <WorkspaceFileWebPreview
        uri={props.previewUri}
        pdf={filePreviewKind({ name: props.relativePath }) === "pdf"}
      />
    );
  }

  if (props.fileContents === null) {
    return <FilePreviewLoading message={gt("Loading file...")} />;
  }

  return (
    <View className="flex-1 bg-sheet" style={{ paddingTop: reservedHeaderInset }}>
      {props.truncated ? (
        <FilePreviewNotice title={gt("Partial file")}>
          {gt("Preview limited to the first 1 MB of a truncated file.")}
        </FilePreviewNotice>
      ) : null}
      {table ? (
        <DelimitedFilePreview table={table} />
      ) : props.activeMode === "preview" && isMarkdown ? (
        <FileMarkdownPreview
          cwd={props.cwd}
          environmentId={props.environmentId}
          markdown={props.fileContents}
          relativePath={props.relativePath}
          threadId={props.threadId}
          onRefresh={props.onRefresh}
        />
      ) : (
        <FileSourceSurface
          key={props.initialLine}
          onQuote={props.onQuote}
          contents={props.fileContents}
          path={props.relativePath}
          initialLine={props.initialLine}
          headerInsetTop={props.truncated || props.paged ? 0 : undefined}
          selectable={props.selectable}
          onRefresh={props.onRefresh}
        />
      )}
    </View>
  );
}
