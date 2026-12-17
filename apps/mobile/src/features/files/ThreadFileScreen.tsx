import { appendSourceQuote } from "@solus/client-core/source-excerpt";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { getComposerDraftSnapshot, rememberComposerDraftSelection, setComposerDraftText } from "../threads/composer-drafts";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { fileSizeLabel } from "@solus-mobile/features/files/lib/file-tree";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { formatFilePathForClipboard } from "@solus-mobile/lib/client/mediaActions";
import { mediaFileReference } from "@solus-mobile/lib/client/mediaReference";
import { filePreviewDelimiter } from "@solus-mobile/lib/shared/delimitedPreview";
import { resolvePathLinkTarget } from "@solus-mobile/lib/shared/fileLinks";
import {
  filePreviewKind,
  isWorkspaceBrowserPreviewPath,
} from "@solus-mobile/lib/shared/filePreview";
import { isWorkspaceImagePreviewPath } from "@solus-mobile/lib/shared/mediaPreview";
import { useGT } from "gt-react-native";
import { type ReactNode, useState } from "react";
import { Platform, View } from "react-native";

import { LoadingScreen } from "../../components/LoadingScreen";
import { AppText as Text } from "../../components/ui/AppText";
import { ControlPill } from "../../components/ui/ControlPill";
import { EmptyState } from "../../components/ui/EmptyState";
import { FilePreviewModal, type FilePreviewSource } from "../../components/ui/FilePreviewModal";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useContentTopInset } from "../../components/ui/useBarInset";
import { m } from "../../i18n/messages";
import { copyTextWithHaptic } from "../../lib/copyTextWithHaptic";
import { type MediaActionsSource } from "../../lib/mediaActionsSource";
import { tryOpenExternalUrl } from "../../lib/openExternalUrl";
import type { MediaVideoPreviewSource } from "../../lib/videoPreviewSource";
import { solus } from "../../runtime";
import { useSearchFolders } from "../threads/use-session-controller";
import { useMediaActions } from "../media/useMediaActions";
import { Inspector, useWorkspacePaneState } from "../layout/AdaptiveWorkspaceLayout";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { useCopyReferenceTarget } from "../keyboard/copyReferenceTarget";
import { FileContent, type FileViewMode } from "./FileContent";
import { FileHeader } from "./FileHeader";
import { FilesBrowserHeader, FilesToolbarBottomFade } from "./FilesBrowserHeader";
import { FileTreeBrowser } from "./FileTreeBrowser";
import { ThreadFileNavigatorPane } from "./thread-file-navigator-pane";
import {
  FilesUnavailable,
  firstRouteParam,
  normalizeRouteLine,
  useThreadFilesWorkspace,
} from "./threadFilesWorkspace";
import { useCheckoutTree } from "./useCheckoutTree";
import { useFileAccess } from "./useFileAccess";
import { MOBILE_FULL_FILE_MAX_BYTES, useFullFileText } from "./useFullFileText";
import { useWorkspaceFileAssetUrlState } from "./workspaceFileAssetUrl";
import {
  basename,
  fileHeaderSubtitle,
  fileRoutePathSegments,
  resolveWorkspaceFilePath,
  resolveWorkspaceRelativeFilePath,
  isAudioPreviewFile,
  isMarkdownPreviewFile,
  isVideoPreviewFile,
} from "./filePath";

type ThreadFileRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId?: string;
  readonly path: string[];
  readonly line?: string;
  readonly cwd?: string;
  readonly projectName?: string;
}>;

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

export function ThreadFileScreen(props: ThreadFileRouteScreenProps) {
  const navigation = useNavigation();
  const gt = useGT();
  const { fileInspector } = useWorkspacePaneState();
  const { appearance, setCodeWordBreak } = useAppearancePreferences();
  const params = props.route.params;
  const targetLine = normalizeRouteLine(firstRouteParam(params.line));
  const { cwd, environmentId, projectName, relativePath, waitingForCheckout, threadId } =
    useThreadFilesWorkspace(props.route.params);
  const fileAccess = useFileAccess(environmentId);
  const { canReadFiles } = fileAccess;
  const targetPath =
    cwd !== null && relativePath !== null ? resolveWorkspaceFilePath(cwd, relativePath) : null;
  const fileQuery = useHostQuery(
    solus.files.previews,
    canReadFiles && environmentId && cwd && relativePath
      ? solus.files.previewKey(environmentId, cwd, relativePath, targetLine)
      : null,
  );
  const metadataPending = fileQuery.isPending && !fileQuery.data && !fileQuery.error;
  const directoryPath = fileQuery.data?.kind === "directory" ? targetPath : null;
  useCopyReferenceTarget(
    directoryPath === null ? "file" : "folder",
    directoryPath ??
      (relativePath === null
        ? null
        : formatFilePathForClipboard(relativePath, resolvePathLinkTarget(relativePath, cwd ?? ""))),
  );
  const fileData = fileQuery.data?.kind === "text" ? fileQuery.data : null;
  const [previewRevision, setPreviewRevision] = useState(0);
  const fullText = useFullFileText({
    hostId: environmentId,
    cwd,
    absolutePath:
      fileData && (fileData.truncated || fileData.page) && fileData.size <= MOBILE_FULL_FILE_MAX_BYTES
        ? fileData.path
        : null,
    revision: JSON.stringify([fileData?.page?.revision, previewRevision]),
  });
  const page = fullText === null ? fileData?.page : undefined;
  const pageInset = useContentTopInset();
  const pageKey = JSON.stringify([environmentId, cwd, relativePath, page?.revision, targetLine]);
  const [pageSelection, setPageSelection] = useState<{ key: string; index: number }>();
  const pageIndex = pageSelection?.key === pageKey ? pageSelection.index : (page?.index ?? 0);
  const pageQuery = useHostQuery(
    solus.files.textPages,
    canReadFiles && environmentId && cwd && fileData && page && pageIndex !== page.index
      ? solus.files.textPageKey(environmentId, cwd, fileData.path, pageIndex, page.revision)
      : null,
  );
  const fileContents = fullText ?? (pageIndex === (page?.index ?? 0) ? (fileData?.contents ?? null) : pageQuery.data);
  const selectPage = (index: number) => setPageSelection({ key: pageKey, index });
  const refreshFile = () => {
    setPageSelection(undefined);
    fileQuery.refresh();
  };
  const [searchQuery, setSearchQuery] = useState("");
  const directoryTree = useCheckoutTree({
    hostId: environmentId,
    cwd: canReadFiles ? directoryPath : null,
    searchQuery,
  });
  const otherFolders = useSearchFolders({ environmentId, threadId, isDraft: false });
  const [modeOverride, setModeOverride] = useState<{
    readonly path: string;
    readonly mode: FileViewMode;
  } | null>(null);
  const [textSelectionPath, setTextSelectionPath] = useState<string | null>(null);
  const previewKey = JSON.stringify([environmentId, threadId, cwd, relativePath, previewRevision]);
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
  const assetPreview = useWorkspaceFileAssetUrlState(environmentId, cwd, assetPath);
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
          environmentId: environmentId,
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
  const canSelectText =
    Platform.OS === "ios" && resolvedActiveMode === "source" && fileContents !== null;
  const selectingText = canSelectText && textSelectionPath === relativePath;

  const handleSelectFile = (path: string, inNewScreen = false) => {
    const targetPath =
      directoryPath === null ? path : resolveWorkspaceFilePath(directoryPath, path);
    const segments = fileRoutePathSegments(
      resolveWorkspaceRelativeFilePath(cwd, targetPath) ?? targetPath,
    );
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
    if (directoryPath !== null || inNewScreen) navigation.dispatch(StackActions.push("ThreadFile", destination));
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
          if (directoryPath !== null) directoryTree.tree?.select(path);
          handleSelectFile(path);
        }}
        onOpenFileInNewScreen={(path) => handleSelectFile(path, true)}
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
        detail={
          fileAccess.isHostReady
            ? gt("This connection cannot read host files.")
            : gt("Reconnect to this environment and try again.")
        }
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
          onRefresh={() => void directoryTree.tree?.refresh()}
          onBack={handleBack}
        />
        <ScreenContent>
          <FileTreeBrowser
            key={JSON.stringify([environmentId, directoryPath])}
            cwd={directoryPath}
            tree={directoryTree.tree}
            view={directoryTree.view}
            error={directoryTree.error}
            isPending={directoryTree.isPending}
            searchQuery={searchQuery}
            selectedPath={directoryTree.view.selectedPath}
            onSelectFile={(path) => {
              directoryTree.tree?.select(path);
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
            detail={errorDisplayMessage(fileQuery.error, m) ?? gt("The host did not return this file.")}
            actionLabel={gt("Try again")}
            onAction={fileQuery.refresh}
          />
        ) : pageQuery.error ? (
          <EmptyState
            title={gt("Page unavailable")}
            detail={errorDisplayMessage(pageQuery.error, m) ?? gt("The host did not return this page.")}
            actionLabel={gt("Reload file")}
            onAction={refreshFile}
          />
        ) : fileQuery.data?.kind === "binary" ? (
          <EmptyState title={gt("Binary file")} detail={fileSizeLabel(fileQuery.data.size)} />
        ) : (
          <FileContent
            key={`${previewKey}:${pageIndex}`}
            activeMode={resolvedActiveMode}
            cwd={cwd}
            environmentId={environmentId}
            previewUri={previewUri}
            previewFailed={assetPreview.failed}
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
            onQuote={threadId && fileData && fileContents !== null && !page && (fullText !== null || !fileData.truncated)
              ? (range) => {
                  const key = scopedThreadKey(environmentId, threadId);
                  const draft = getComposerDraftSnapshot(key);
                  const text = appendSourceQuote(draft.text, fileData.path, fileContents, range);
                  if (text === draft.text) return;
                  setComposerDraftText(key, text);
                  rememberComposerDraftSelection(key, text, { start: text.length, end: text.length });
                  handleReturnToThread();
                }
              : undefined}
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
