import { resolveHighlightTheme } from "../../lib/highlights";
import { useSyntaxTheme } from "../../solus/use-syntax-theme";
import { MOBILE_FULL_FILE_MAX_BYTES, useFullFileText } from "./useFullFileText";
import { useWorkspaceFileAssetUrlState } from "./workspaceFileAssetUrl";
import { readEntry, readTextPage } from "../../solus/checkout-files";
import { useCheckoutAccess, useCheckoutLocation } from "../../solus/use-checkout-files";
import { useSearchFolders } from "../../solus/use-session-controller";
import { fileSizeLabel } from "@solus-mobile/features/files/lib/file-tree";
import { FilesBrowserHeader, FilesToolbarBottomFade } from "./FilesBrowserHeader";
import { formatFilePathForClipboard } from "@t3tools/client-runtime/media-actions";
import { resolvePathLinkTarget } from "@t3tools/shared/fileLinks";
import {
  StackActions,
  useNavigation,
  usePreventRemove,
  type StaticScreenProps,
} from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { type ComponentProps, type ReactNode, useId, useState } from "react";
import { Platform, View } from "react-native";
import { EnvironmentId, ThreadId } from "@t3tools/contracts";
import {
  isWorkspaceBrowserPreviewPath,
  isWorkspaceImagePreviewPath,
} from "@t3tools/shared/filePreview";
import { mediaFileReference } from "@t3tools/client-runtime/media-reference";

import { ScreenContent } from "../../components/ui/ScreenContent";
import { ControlPill } from "../../components/ui/ControlPill";
import { AppText as Text } from "../../components/ui/AppText";
import { filePreviewDelimiter, parseDelimitedPreview } from "@t3tools/shared/delimitedPreview";
import { DelimitedFilePreview } from "./DelimitedFilePreview";
import { AudioFilePreview } from "./AudioFilePreview";
import { EmptyState } from "../../components/ui/EmptyState";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { LoadingScreen } from "../../components/LoadingScreen";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { filePreviewKind } from "@t3tools/shared/filePreview";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import type { MediaVideoPreviewSource } from "../../lib/videoPreviewSource";
import { useMediaActions } from "../../state/mediaActions";
import { type MediaActionsSource } from "../../lib/mediaActionsSource";
import { useEnvironmentQuery } from "../../state/query";
import type { AssetUrlFailureReason } from "../../state/asset-url-state";
import {
  Inspector,
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ThreadRouteScreen } from "../threads/ThreadRouteScreen";
import { FilePreviewLoading, FilePreviewNotice } from "./FilePreviewFeedback";
import { FileMarkdownPreview } from "./FileMarkdownPreview";
import { FileTreeBrowser } from "./FileTreeBrowser";
import { useFileTreeEntries } from "./useFileTreeEntries";
import { preloadWorkspaceFileContents } from "./preload-workspace-file";
import { SourceFileSurface } from "./SourceFileSurface";
import { ThreadFileNavigatorPane } from "./thread-file-navigator-pane";
import { AppBar } from "../../components/ui/AppBar";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { WorkspaceFileImagePreview } from "./WorkspaceFileImagePreview";
import { WorkspaceFilePreviewError } from "./WorkspaceFilePreviewError";
import { WorkspaceFileVideoPreview } from "./WorkspaceFileVideoPreview";
import { WorkspaceFileWebPreview } from "./WorkspaceFileWebPreview";
import {
  basename,
  fileHeaderSubtitle,
  fileRoutePathSegments,
  resolveWorkspaceFilePath,
  resolveWorkspaceRelativeFilePath,
  isAudioPreviewFile,
  isMarkdownPreviewFile,
  isSvgImagePreviewFile,
  isVideoPreviewFile,
} from "./filePath";

function FileHeader(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly activeMode: string;
  readonly fileInspectorSupported: boolean;
  readonly onBack: () => void;
  readonly onReturnToThread: () => void;
  readonly actions: ReadonlyArray<{
    readonly id: string;
    readonly title: string;
    readonly icon: string;
    readonly inline: boolean;
    readonly onPress: () => unknown;
    readonly disabled?: boolean;
  }>;
}) {
  const { toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const gt = useGT();
  const { panes } = useWorkspacePaneState();
  const modes = props.actions.filter(({ inline }) => inline);
  return (
    <AppBar
      title={props.title}
      subtitle={props.subtitle}
      onBack={props.onBack}
      hideBottomBorder
      backInSplitView={
        props.fileInspectorSupported
          ? {
              accessibilityLabel: gt("Return to chat"),
              icon: "chevron.left",
              onPress: props.onReturnToThread,
            }
          : undefined
      }
      actions={
        props.fileInspectorSupported
          ? [
              {
                accessibilityLabel: panes.auxiliaryPaneVisible
                  ? gt("Hide file navigator")
                  : gt("Show file navigator"),
                icon: "sidebar.right",
                selected: panes.auxiliaryPaneVisible,
                onPress: toggleAuxiliaryPane,
              },
            ]
          : undefined
      }
      menus={[
        {
          title: gt("File actions"),
          icon: "ellipsis",
          separateBackground: false,
          items: [
            ...(modes.length > 0
              ? [
                  {
                    id: "modes",
                    inline: true,
                    items: modes.map((action) => ({
                      ...action,
                      selected: action.id === props.activeMode,
                    })),
                  },
                ]
              : []),
            ...props.actions.filter(({ inline }) => !inline),
          ],
        },
      ]}
    />
  );
}

type FileViewMode = "preview" | "source";

function firstRouteParam(value: string | string[] | undefined): string | null {
  const first = Array.isArray(value) ? value[0] : value;
  return first === undefined || first.trim().length === 0 ? null : first;
}

function normalizeRoutePath(value: string | string[] | undefined): string | null {
  const path = Array.isArray(value) ? value.join("/") : value;
  if (path === undefined || path.trim().length === 0) {
    return null;
  }
  return path;
}

function normalizeRouteLine(value: string | null): number | null {
  if (value === null) {
    return null;
  }
  const parsed = Number(value);
  return Number.isInteger(parsed) && parsed > 0 ? parsed : null;
}

function defaultViewMode(path: string | null): FileViewMode {
  return path !== null &&
    (isWorkspaceBrowserPreviewPath(path) ||
      isWorkspaceImagePreviewPath(path) ||
      isVideoPreviewFile(path) ||
      isAudioPreviewFile(path) ||
      filePreviewDelimiter({ name: path }) !== null)
    ? "preview"
    : "source";
}

// Android numbered rows are separate text views, so a long-press opens the whole file as one
// selectable text at that line. Back returns to the numbered rows at the same line.
function FileSourceSurface(props: ComponentProps<typeof SourceFileSurface>) {
  const navigation = useNavigation();
  const [selection, setSelection] = useState<{
    readonly line: number;
    readonly active: boolean;
  } | null>(null);
  usePreventRemove(selection?.active === true, ({ data }) => {
    setSelection((value) => value && { ...value, active: false });
    // The re-dispatched action skips this guard, so "Return to chat" still leaves in one tap.
    if (data.action.type !== "GO_BACK" && data.action.type !== "POP") {
      navigation.dispatch(data.action);
    }
  });
  return (
    <SourceFileSurface
      {...props}
      initialLine={selection?.line ?? props.initialLine}
      selectable={props.selectable === true || selection?.active === true}
      onLongPressLine={
        Platform.OS === "android" ? (line) => setSelection({ line, active: true }) : undefined
      }
    />
  );
}

function FileContent(props: {
  readonly activeMode: FileViewMode;
  readonly cwd: string;
  readonly environmentId: EnvironmentId;
  readonly previewUri: string | null;
  readonly previewFailure: AssetUrlFailureReason | null;
  readonly onRetryPreview: () => void;
  readonly videoSource: MediaVideoPreviewSource | null;
  readonly mediaSource?: MediaActionsSource;
  readonly resolveVideoUri: () => Promise<string | null>;
  readonly fileContents: string | null;
  readonly relativePath: string;
  readonly threadId: ThreadId | null;
  readonly initialLine: number | null;
  readonly truncated: boolean;
  readonly paged?: boolean;
  readonly selectable: boolean;
  readonly onRefresh?: () => Promise<void> | void;
}) {
  const gt = useGT();
  // Reopening a mutable host file must not reuse a poster from an earlier visit.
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

  if (needsAssetUrl && props.previewFailure !== null) {
    return (
      <WorkspaceFilePreviewError
        environmentId={props.environmentId}
        reason={props.previewFailure}
        onRetry={props.onRetryPreview}
      />
    );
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
      {props.activeMode === "preview" && delimiter ? (
        <DelimitedFilePreview table={parseDelimitedPreview(props.fileContents, delimiter)} />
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

type ThreadFilesRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId?: string;
  readonly cwd?: string;
  readonly projectName?: string;
}>;

type ThreadFileRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId?: string;
  readonly path: string[];
  readonly line?: string;
  readonly cwd?: string;
  readonly projectName?: string;
}>;

function useThreadFilesWorkspace(params: {
  readonly environmentId?: string | string[];
  readonly threadId?: string | string[];
  readonly cwd?: string | string[];
  readonly projectName?: string | string[];
  readonly path?: string | string[];
}) {
  const routeEnvironmentId = firstRouteParam(params.environmentId);
  const routeThreadId = firstRouteParam(params.threadId);
  const routeCwd = firstRouteParam(params.cwd);
  const routeProjectName = firstRouteParam(params.projectName);
  const location = useCheckoutLocation(routeEnvironmentId, routeThreadId);
  const cwd = routeCwd ?? location.cwd ?? null;
  const environmentId = routeEnvironmentId ? EnvironmentId.make(routeEnvironmentId) : null;
  const threadId = routeThreadId ? ThreadId.make(routeThreadId) : null;
  return {
    cwd,
    environmentId,
    projectName: routeProjectName ?? (cwd ? basename(cwd) : "Files"),
    relativePath: normalizeRoutePath(params.path),
    waitingForCheckout: !cwd && location.pending,
    threadId,
  };
}

function FilesUnavailable({
  title,
  detail,
  onBack,
}: {
  title?: string;
  detail?: string;
  onBack: () => void;
}) {
  const gt = useGT();
  return (
    <View className="flex-1 bg-sheet">
      <AppBar
        title={gt("Files", { $context: "screen title, workspace files" })}
        onBack={onBack}
        onBackToList={onBack}
        hideBottomBorder
      />
      <ScreenContent>
        <View className="flex-1 items-center justify-center px-6">
          <EmptyState
            title={title ?? gt("Files unavailable")}
            detail={detail ?? gt("This thread does not have an active workspace path.")}
          />
        </View>
      </ScreenContent>
    </View>
  );
}

export function ThreadFilesTreeScreen(props: ThreadFilesRouteScreenProps) {
  const navigation = useNavigation();
  const gt = useGT();
  const { fileInspector } = useWorkspacePaneState();
  const [searchQuery, setSearchQuery] = useState("");
  const { themeAppearance } = useAppearancePreferences();
  const highlightTheme = resolveHighlightTheme(themeAppearance, useSyntaxTheme(themeAppearance));
  const { cwd, environmentId, projectName, waitingForCheckout, threadId } = useThreadFilesWorkspace(
    props.route.params,
  );
  const hasFileInspector = fileInspector.supported && threadId !== null;
  const fileAccess = useCheckoutAccess(environmentId);
  const { canReadFiles } = fileAccess;
  const otherFolders = useSearchFolders({ environmentId, threadId, isDraft: false });
  const entriesQuery = useFileTreeEntries({
    environmentId,
    cwd: canReadFiles && !hasFileInspector ? cwd : null,
    searchQuery,
    otherFolders,
  });
  const handleReturnToThread = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    if (environmentId !== null && threadId !== null) {
      navigation.dispatch(
        StackActions.replace("Thread", {
          environmentId: String(environmentId),
          threadId: String(threadId),
        }),
      );
    }
  };

  const handleSelectFile = (path: string) => {
    if (environmentId === null || cwd === null) {
      return;
    }
    const params = {
      environmentId: String(environmentId),
      cwd,
      projectName,
      ...(threadId === null ? {} : { threadId: String(threadId) }),
      // A match in another folder has an absolute path; the host reads it as the `@` menu's does.
      path: fileRoutePathSegments(path),
    };
    if (threadId === null) {
      navigation.navigate("NewTaskFile", params);
      return;
    }
    if (hasFileInspector) {
      navigation.dispatch(StackActions.replace("ThreadFile", params));
      return;
    }
    navigation.navigate("ThreadFile", params);
  };
  const renderInspector = () =>
    environmentId !== null && cwd !== null ? (
      <ThreadFileNavigatorPane
        cwd={cwd}
        environmentId={environmentId}
        projectName={projectName}
        otherFolders={otherFolders}
        selectedPath={null}
        onSelectFile={handleSelectFile}
      />
    ) : null;
  const handlePreviewFile = (relativePath: string) => {
    if (environmentId === null || cwd === null) {
      return;
    }
    preloadWorkspaceFileContents({
      cwd,
      environmentId,
      relativePath,
      theme: highlightTheme,
    });
  };
  if (environmentId === null || waitingForCheckout) {
    if (hasFileInspector) {
      return (
        <ThreadRouteScreen
          onReturnToThread={handleReturnToThread}
          renderInspector={renderInspector}
          route={props.route}
        />
      );
    }
    return <LoadingScreen message={gt("Opening files...")} messagePlacement="above-spinner" />;
  }

  if (!canReadFiles) {
    if (fileAccess.isPending) {
      return (
        <LoadingScreen message={gt("Checking file access...")} messagePlacement="above-spinner" />
      );
    }
    return (
      <FilesUnavailable
        detail={fileAccess.error ?? gt("This connection cannot read host files.")}
        onBack={handleReturnToThread}
      />
    );
  }
  if (cwd === null) {
    return <FilesUnavailable onBack={handleReturnToThread} />;
  }

  if (hasFileInspector) {
    return (
      <ThreadRouteScreen
        onReturnToThread={handleReturnToThread}
        renderInspector={renderInspector}
        route={props.route}
      />
    );
  }

  return (
    <View className="flex-1">
      <FilesBrowserHeader
        projectName={projectName}
        searchQuery={searchQuery}
        onSearchQueryChange={setSearchQuery}
        onRefresh={entriesQuery.refresh}
        onBack={handleReturnToThread}
      />
      <ScreenContent>
        <FileTreeBrowser
          key={JSON.stringify([environmentId, cwd])}
          cwd={cwd}
          revealSelection={entriesQuery.revealSelection}
          expandedPaths={entriesQuery.expandedPaths}
          setExpandedPaths={entriesQuery.setExpandedPaths}
          entries={entriesQuery.entries}
          loadingDirectories={entriesQuery.loadingDirectories}
          onLoadDirectory={entriesQuery.loadDirectory}
          error={entriesQuery.error}
          isPending={entriesQuery.isPending}
          isRefreshing={entriesQuery.isRefreshing}
          searchQuery={searchQuery}
          searchResultPaths={entriesQuery.searchResultPaths}
          folderEntries={entriesQuery.folderEntries}
          searchTruncated={entriesQuery.searchTruncated}
          selectedPath={entriesQuery.selectedPath}
          onPreviewFile={handlePreviewFile}
          onRefresh={entriesQuery.refresh}
          onSelectFile={(path) => {
            entriesQuery.selectPath(path);
            handleSelectFile(path);
          }}
        />
        <FilesToolbarBottomFade />
      </ScreenContent>
    </View>
  );
}

export function ThreadFileScreen(props: ThreadFileRouteScreenProps) {
  const navigation = useNavigation();
  const gt = useGT();
  const { fileInspector } = useWorkspacePaneState();
  const { appearance, setCodeWordBreak } = useAppearancePreferences();
  const params = props.route.params;
  const targetLine = normalizeRouteLine(firstRouteParam(params.line));
  const { cwd, environmentId, projectName, relativePath, waitingForCheckout, threadId } =
    useThreadFilesWorkspace(props.route.params);
  const fileAccess = useCheckoutAccess(environmentId);
  const { canReadFiles } = fileAccess;
  const targetPath =
    cwd !== null && relativePath !== null ? resolveWorkspaceFilePath(cwd, relativePath) : null;
  const fileQuery = useEnvironmentQuery(
    canReadFiles && environmentId && cwd && relativePath
      ? readEntry({
          accountKey: fileAccess.accountKey,
          environmentId,
          input: { cwd, relativePath, ...(targetLine && { line: targetLine }) },
        })
      : null,
  );
  const metadataPending = fileQuery.isPending && !fileQuery.data && !fileQuery.error;
  const directoryPath = fileQuery.data?.kind === "directory" ? targetPath : null;
  const fileData = fileQuery.data?.kind === "text" ? fileQuery.data : null;
  const [previewRevision, setPreviewRevision] = useState(0);
  const fullText = useFullFileText({
    environmentId, threadId, cwd,
    absolutePath: fileData && (fileData.truncated || fileData.page) && fileData.size <= MOBILE_FULL_FILE_MAX_BYTES
      ? fileData.path : null,
    revision: JSON.stringify([fileAccess.accountKey, fileData?.page?.revision, previewRevision]),
  });
  const page = fullText === null ? fileData?.page : undefined;
  const pageInset = useContentTopInset();
  const pageKey = JSON.stringify([fileAccess.accountKey, environmentId, cwd, relativePath, page?.revision, targetLine]);
  const [pageSelection, setPageSelection] = useState<{ key: string; index: number }>();
  const pageIndex = pageSelection?.key === pageKey ? pageSelection.index : (page?.index ?? 0);
  const pageQuery = useEnvironmentQuery(
    canReadFiles && environmentId && cwd && fileData && page && pageIndex !== page.index
      ? readTextPage({
          accountKey: fileAccess.accountKey,
          environmentId,
          input: { cwd, path: fileData.path, index: pageIndex, revision: page.revision },
        })
      : null,
  );
  const fileContents = fullText ?? (pageIndex === (page?.index ?? 0) ? (fileData?.contents ?? null) : pageQuery.data);
  const selectPage = (index: number) => setPageSelection({ key: pageKey, index });
  const refreshFile = () => {
    setPageSelection(undefined);
    fileQuery.refresh();
  };
  const [searchQuery, setSearchQuery] = useState("");
  // A folder opened from the tree searches only that folder, as before.
  const entriesQuery = useFileTreeEntries({
    environmentId,
    cwd: canReadFiles ? directoryPath : null,
    searchQuery,
  });
  const otherFolders = useSearchFolders({ environmentId, threadId, isDraft: false });
  const [modeOverride, setModeOverride] = useState<{
    readonly path: string;
    readonly mode: FileViewMode;
  } | null>(null);
  const [textSelectionPath, setTextSelectionPath] = useState<string | null>(null);
  const previewKey = JSON.stringify([environmentId, cwd, relativePath, previewRevision]);
  const [fullScreenPreview, setFullScreenPreview] = useState<FilePreviewSource | null>(null);
  const isVideoFile = relativePath !== null && isVideoPreviewFile(relativePath);
  const isAudioFile = relativePath !== null && !isVideoFile && isAudioPreviewFile(relativePath);
  const isBrowserFile =
    fileQuery.data?.kind === "media" &&
    relativePath !== null &&
    isWorkspaceBrowserPreviewPath(relativePath);
  const isImageFile =
    relativePath !== null && !isVideoFile && isWorkspaceImagePreviewPath(relativePath);
  const canPreview =
    !page &&
    relativePath !== null &&
    (isMarkdownPreviewFile(relativePath) ||
      isBrowserFile ||
      isImageFile ||
      isVideoFile ||
      isAudioFile ||
      filePreviewDelimiter({ name: relativePath }) !== null);
  const activeMode =
    relativePath !== null && modeOverride?.path === relativePath
      ? modeOverride.mode
      : targetLine !== null && filePreviewDelimiter({ name: relativePath ?? "" }) !== null
        ? "source"
        : defaultViewMode(relativePath);
  const resolvedActiveMode =
    isVideoFile || isAudioFile ? "preview" : canPreview ? activeMode : "source";
  const assetPath = canReadFiles && fileQuery.data?.kind === "media" ? fileQuery.data.path : null;
  const assetPreview = useWorkspaceFileAssetUrlState(
    environmentId,
    cwd,
    assetPath,
    fileAccess.accountKey,
  );
  const previewUri = assetPreview.uri;
  const mediaSource: MediaActionsSource | undefined =
    previewUri && relativePath && targetPath
      ? {
          reference: mediaFileReference(targetPath, cwd),
          name: basename(relativePath),
          mimeType:
            fileQuery.data?.kind === "media"
              ? fileQuery.data.media.mime
              : "application/octet-stream",
          uri: previewUri,
        }
      : undefined;
  const checkoutFile = fileQuery.data && fileQuery.data.kind !== "directory" ? fileQuery.data : null;
  const checkoutRelativePath = checkoutFile && resolveWorkspaceRelativeFilePath(cwd, checkoutFile.displayPath);
  const saveSource: MediaActionsSource | undefined =
    checkoutRelativePath && checkoutFile && cwd && environmentId
      ? {
          environmentId,
          name: basename(checkoutRelativePath),
          mimeType: checkoutFile.kind === "media" ? checkoutFile.media.mime
            : checkoutFile.kind === "text" ? checkoutFile.mimeType ?? "text/plain"
            : "application/octet-stream",
          resource: { _tag: "draft-workspace-file", cwd, path: checkoutRelativePath, disposition: "attachment" },
        }
      : undefined;
  const mediaActions = useMediaActions(saveSource ?? mediaSource);
  const saveAction = saveSource ? mediaActions.actions.find(({ id }) => id === "save") : undefined;
  const videoSource: MediaVideoPreviewSource | null =
    isVideoFile && previewUri && relativePath
      ? {
          type: "media",
          uri: previewUri,
          name: basename(relativePath),
          mimeType: mediaSource?.mimeType ?? "video/mp4",
          actionsSource: mediaSource,
        }
      : null;
  const handleRetryPreview = () => {
    assetPreview.refresh();
    setPreviewRevision((current) => current + 1);
  };
  // iOS only: Android lays out a whole-file selectable TextView on the UI thread, which stalls.
  const canSelectText =
    Platform.OS === "ios" && resolvedActiveMode === "source" && fileContents !== null;
  const selectingText = canSelectText && textSelectionPath === relativePath;

  const handleSelectFile = (path: string) => {
    const targetPath =
      directoryPath === null ? path : resolveWorkspaceFilePath(directoryPath, path);
    const segments = fileRoutePathSegments(
      resolveWorkspaceRelativeFilePath(cwd, targetPath) ?? targetPath,
    );
    // A draft has no thread. `ThreadFile` would stringify null and then wait forever for a
    // thread to resolve, so a draft stays on its own route and carries its workspace along.
    if (threadId === null) {
      navigation.dispatch(
        StackActions.push("NewTaskFile", {
          environmentId: String(environmentId),
          ...(cwd === null ? {} : { cwd }),
          projectName,
          path: segments,
        }),
      );
      return;
    }
    const destination = {
      environmentId: String(environmentId),
      threadId: String(threadId),
      cwd: cwd ?? undefined,
      projectName,
      path: segments,
    };
    if (directoryPath !== null) navigation.dispatch(StackActions.push("ThreadFile", destination));
    else navigation.navigate("ThreadFile", destination);
  };
  const renderInspector = () =>
    fileInspector.supported && environmentId !== null && cwd !== null ? (
      <ThreadFileNavigatorPane
        cwd={directoryPath ?? cwd}
        environmentId={environmentId}
        projectName={directoryPath ?? projectName}
        {...(directoryPath === null && { otherFolders })}
        selectedPath={directoryPath === null ? relativePath : null}
        onSelectFile={(path) => {
          if (directoryPath !== null) entriesQuery.selectPath(path);
          handleSelectFile(path);
        }}
      />
    ) : undefined;
  const inspector = fileInspector.supported ? (
    <Inspector
      content={{
        active: "files",
        resetKeys: [threadId, cwd],
        panes: [{ key: "files", render: renderInspector }],
      }}
    />
  ) : null;
  const withInspector = (content: ReactNode) => (
    <>
      {inspector}
      {content}
    </>
  );

  const fileMenuActions = (() => {
    if (relativePath === null) return [];
    const canToggleMode = !!fileData && canPreview && !isImageFile && !isVideoFile && !isAudioFile;
    return [
      canToggleMode
        ? ({
            id: "preview",
            title: filePreviewDelimiter({ name: relativePath })
              ? gt("Table", { $context: "file view mode" })
              : gt("Preview", { $context: "file view mode" }),
            icon: filePreviewDelimiter({ name: relativePath }) ? "tablecells" : "eye",
            inline: true,
            onPress: () => setModeOverride({ path: relativePath, mode: "preview" }),
          } as const)
        : null,
      canToggleMode
        ? ({
            id: "source",
            title: gt("Source", { $context: "file view mode, raw source text" }),
            icon: "doc.text",
            inline: true,
            onPress: () => setModeOverride({ path: relativePath, mode: "source" }),
          } as const)
        : null,
      resolvedActiveMode === "source"
        ? ({
            id: "word-wrap",
            title: appearance.codeWordBreak ? gt("Disable word wrap") : gt("Enable word wrap"),
            icon: "text.alignleft",
            inline: false,
            onPress: () => setCodeWordBreak(!appearance.codeWordBreak),
          } as const)
        : null,
      canSelectText
        ? ({
            id: "select-text",
            title: selectingText ? gt("Done selecting") : gt("Select text"),
            icon: "character.cursor.ibeam",
            inline: false,
            onPress: () => setTextSelectionPath(selectingText ? null : relativePath),
          } as const)
        : null,
      saveAction
        ? ({
            id: saveAction.id,
            title: saveAction.title,
            icon: "square.and.arrow.up",
            inline: false,
            onPress: saveAction.run,
            disabled: saveAction.disabled,
          } as const)
        : null,
      ...(mediaSource
        ? mediaActions.actions
            .filter(({ id }) => id !== "open-file" && (!saveAction || id !== "save"))
            .map((action) => ({
              id: action.id,
              title: action.title,
              icon:
                action.id === "save" ? ("square.and.arrow.up" as const) : ("doc.on.doc" as const),
              inline: false,
              onPress: action.run,
              disabled: action.disabled,
            }))
        : [
            {
              id: "copy-path",
              title: gt("Copy path"),
              icon: "doc.on.doc",
              inline: false,
              onPress: () =>
                copyTextWithHaptic(
                  formatFilePathForClipboard(
                    relativePath,
                    resolvePathLinkTarget(relativePath, cwd ?? ""),
                  ),
                ),
            } as const,
          ]),
      fileContents !== null
        ? ({
            id: "copy-contents",
            title: page ? gt("Copy page") : fullText === null && fileData?.truncated ? gt("Copy preview") : gt("Copy contents"),
            icon: "doc.on.doc",
            inline: false,
            onPress: () => copyTextWithHaptic(fileContents),
          } as const)
        : null,
      filePreviewKind({ name: relativePath }) === "pdf" && previewUri !== null
        ? ({
            id: "open-pdf",
            title: gt("Open PDF"),
            icon: "arrow.up.left.and.arrow.down.right",
            inline: false,
            onPress: () =>
              setFullScreenPreview({
                kind: "pdf",
                uri: previewUri,
                name: basename(relativePath),
                actionsSource: mediaSource,
              }),
          } as const)
        : null,
      isBrowserFile && typeof previewUri === "string"
        ? ({
            id: "open-browser",
            title: Platform.OS === "ios" ? gt("Open in Safari") : gt("Open in browser"),
            icon: "safari",
            inline: false,
            onPress: () => tryOpenExternalUrl(previewUri, "file-preview"),
          } as const)
        : null,
      resolvedActiveMode === "preview" &&
      (isBrowserFile || isImageFile || isVideoFile || isAudioFile)
        ? ({
            id: "refresh",
            title: gt("Refresh", { $context: "verb, reloads the file" }),
            icon: "arrow.clockwise",
            inline: false,
            onPress: async () => {
              assetPreview.refresh();
              setPreviewRevision((current) => current + 1);
            },
          } as const)
        : null,
    ].filter((action) => action !== null);
  })();

  const handleReturnToThread = () => {
    if (environmentId !== null && threadId !== null) {
      navigation.dispatch(
        StackActions.replace("Thread", {
          environmentId: String(environmentId),
          threadId: String(threadId),
        }),
      );
    }
  };
  const handleBack = () => {
    if (navigation.canGoBack()) {
      navigation.goBack();
      return;
    }
    handleReturnToThread();
  };

  if (environmentId === null || waitingForCheckout) {
    return withInspector(
      <LoadingScreen message={gt("Opening file...")} messagePlacement="above-spinner" />,
    );
  }

  if (!canReadFiles) {
    if (fileAccess.isPending) {
      return withInspector(
        <LoadingScreen message={gt("Checking file access...")} messagePlacement="above-spinner" />,
      );
    }
    return withInspector(
      <FilesUnavailable
        detail={fileAccess.error ?? gt("This connection cannot read host files.")}
        onBack={handleBack}
      />,
    );
  }
  if (cwd === null) {
    return withInspector(<FilesUnavailable onBack={handleBack} />);
  }

  if (relativePath === null) {
    return withInspector(
      <FilesUnavailable
        title={gt("File unavailable")}
        detail={gt("This file path is invalid.")}
        onBack={handleBack}
      />,
    );
  }

  if (metadataPending) {
    return withInspector(
      <LoadingScreen message={gt("Opening file...")} messagePlacement="above-spinner" />,
    );
  }
  if (directoryPath !== null) {
    return withInspector(
      <View className="flex-1 bg-sheet">
        <FilesBrowserHeader
          projectName={directoryPath}
          searchQuery={searchQuery}
          onSearchQueryChange={setSearchQuery}
          onRefresh={entriesQuery.refresh}
          onBack={handleBack}
        />
        <ScreenContent>
          <FileTreeBrowser
            key={JSON.stringify([environmentId, directoryPath])}
            cwd={directoryPath}
            revealSelection={entriesQuery.revealSelection}
            expandedPaths={entriesQuery.expandedPaths}
            setExpandedPaths={entriesQuery.setExpandedPaths}
            entries={entriesQuery.entries}
            loadingDirectories={entriesQuery.loadingDirectories}
            onLoadDirectory={entriesQuery.loadDirectory}
            error={entriesQuery.error}
            isPending={entriesQuery.isPending}
            isRefreshing={entriesQuery.isRefreshing}
            searchQuery={searchQuery}
            searchResultPaths={entriesQuery.searchResultPaths}
            searchTruncated={entriesQuery.searchTruncated}
            selectedPath={entriesQuery.selectedPath}
            onRefresh={entriesQuery.refresh}
            onSelectFile={(path) => {
              entriesQuery.selectPath(path);
              handleSelectFile(path);
            }}
          />
          <FilesToolbarBottomFade />
        </ScreenContent>
      </View>,
    );
  }

  const headerSubtitle = fileHeaderSubtitle(projectName, relativePath);

  return withInspector(
    <View className="flex-1 bg-sheet">
      <FileHeader
        title={basename(relativePath)}
        subtitle={headerSubtitle}
        activeMode={resolvedActiveMode}
        fileInspectorSupported={fileInspector.supported}
        onBack={handleBack}
        onReturnToThread={handleReturnToThread}
        actions={fileMenuActions}
      />
      <ScreenContent>
        {page ? (
          <View
            className="flex-row flex-wrap items-center justify-center gap-2 border-b border-border px-2 pb-2"
            style={{ paddingTop: pageInset }}
          >
            <ControlPill label={gt("First")} disabled={pageIndex === 0} onPress={() => selectPage(0)} />
            <ControlPill label={gt("Previous")} disabled={pageIndex === 0} onPress={() => selectPage(pageIndex - 1)} />
            <Text className="text-xs tabular-nums text-foreground-muted" accessibilityLiveRegion="polite">
              {gt("Page {page} of {count}", { page: pageIndex + 1, count: page.count })}
            </Text>
            <ControlPill label={gt("Next")} disabled={pageIndex + 1 >= page.count} onPress={() => selectPage(pageIndex + 1)} />
            <ControlPill label={gt("Last")} disabled={pageIndex + 1 >= page.count} onPress={() => selectPage(page.count - 1)} />
          </View>
        ) : null}
        {fileQuery.error ? (
          <EmptyState
            title={gt("File unavailable")}
            detail={fileQuery.error}
            actionLabel={gt("Try again")}
            onAction={fileQuery.refresh}
          />
        ) : pageQuery.error ? (
          <EmptyState title={gt("Page unavailable")} detail={pageQuery.error}
            actionLabel={gt("Reload file")} onAction={refreshFile} />
        ) : fileQuery.data?.kind === "binary" ? (
          <EmptyState title={gt("Binary file")} detail={fileSizeLabel(fileQuery.data.size)} />
        ) : (
          <FileContent
            key={`${previewKey}:${pageIndex}`}
            activeMode={resolvedActiveMode}
            cwd={cwd}
            environmentId={environmentId}
            previewUri={previewUri}
            previewFailure={assetPreview.failed ? "failed" : null}
            onRetryPreview={handleRetryPreview}
            videoSource={videoSource}
            mediaSource={mediaSource}
            resolveVideoUri={assetPreview.resolve}
            fileContents={fileContents}
            initialLine={page ? (pageIndex === page.index ? page.targetLine ?? null : null) : targetLine}
            relativePath={relativePath}
            threadId={threadId}
            truncated={fullText === null && (fileData?.truncated ?? false)}
            paged={!!page}
            selectable={selectingText}
            onRefresh={refreshFile}
          />
        )}
      </ScreenContent>
      <FilePreviewModal
        source={fullScreenPreview}
        onRequestClose={() => setFullScreenPreview(null)}
      />
    </View>,
  );
}
