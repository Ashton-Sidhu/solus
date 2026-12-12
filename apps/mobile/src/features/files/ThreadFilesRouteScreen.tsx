import { StackActions, useNavigation, type StaticScreenProps } from "@react-navigation/native";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { View } from "react-native";

import { LoadingScreen } from "../../components/LoadingScreen";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useCopyReferenceTarget } from "../keyboard/copyReferenceTarget";
import { useSearchFolders } from "../threads/use-session-controller";
import { useWorkspacePaneState } from "../layout/AdaptiveWorkspaceLayout";
import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { ThreadRouteScreen } from "../threads/ThreadRouteScreen";
import { FilesBrowserHeader, FilesToolbarBottomFade } from "./FilesBrowserHeader";
import { FileTreeBrowser } from "./FileTreeBrowser";
import { preloadWorkspaceFileContents } from "./preload-workspace-file";
import { ThreadFileNavigatorPane } from "./thread-file-navigator-pane";
import { FilesUnavailable, useThreadFilesWorkspace } from "./threadFilesWorkspace";
import { useCheckoutTree } from "./useCheckoutTree";
import { useFileAccess } from "./useFileAccess";
import { fileRoutePathSegments } from "./filePath";

export { ThreadFileScreen } from "./ThreadFileScreen";

type ThreadFilesRouteScreenProps = StaticScreenProps<{
  readonly environmentId: string;
  readonly threadId?: string;
  readonly cwd?: string;
  readonly projectName?: string;
}>;

export function ThreadFilesTreeScreen(props: ThreadFilesRouteScreenProps) {
  const navigation = useNavigation();
  const gt = useGT();
  const { fileInspector } = useWorkspacePaneState();
  const [searchQuery, setSearchQuery] = useState("");
  const { themeAppearance: highlightTheme } = useAppearancePreferences();
  const { cwd, environmentId, projectName, waitingForCheckout, threadId } = useThreadFilesWorkspace(
    props.route.params,
  );
  useCopyReferenceTarget("folder", cwd);
  const hasFileInspector = fileInspector.supported && threadId !== null;
  const fileAccess = useFileAccess(environmentId);
  const { canReadFiles } = fileAccess;
  const otherFolders = useSearchFolders({ environmentId, threadId, isDraft: false });
  const { tree, view, isPending, error } = useCheckoutTree({
    hostId: environmentId,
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
      hostId: environmentId,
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
        detail={
          fileAccess.isHostReady
            ? gt("This connection cannot read host files.")
            : gt("Reconnect to this environment and try again.")
        }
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
        onRefresh={() => void tree?.refresh()}
        onBack={handleReturnToThread}
      />
      <ScreenContent>
        <FileTreeBrowser
          key={JSON.stringify([environmentId, cwd])}
          cwd={cwd}
          tree={tree}
          view={view}
          error={error}
          isPending={isPending}
          searchQuery={searchQuery}
          selectedPath={view.selectedPath}
          onPreviewFile={handlePreviewFile}
          onSelectFile={(path) => {
            tree?.select(path);
            handleSelectFile(path);
          }}
        />
        <FilesToolbarBottomFade />
      </ScreenContent>
    </View>
  );
}
