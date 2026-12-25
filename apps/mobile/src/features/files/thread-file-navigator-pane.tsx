import { AppBar } from "../../components/ui/AppBar";
import { ScreenContent } from "../../components/ui/ScreenContent";
import { useGT } from "gt-react-native";
import { useState } from "react";
import { SheetPane } from "../../components/ui/SheetPane";

import { useAppearancePreferences } from "../settings/appearance/AppearancePreferencesProvider";
import { FileTreeBrowser } from "./FileTreeBrowser";
import { useCheckoutTree } from "./useCheckoutTree";
import { useFileAccess } from "./useFileAccess";
import { preloadWorkspaceFileContents } from "./preload-workspace-file";

export function ThreadFileNavigatorPane(props: {
  readonly cwd: string;
  readonly environmentId: string;
  readonly projectName: string;
  readonly otherFolders?: string;
  readonly selectedPath: string | null;
  readonly onSelectFile: (path: string) => void;
  readonly onOpenFileInNewScreen?: (path: string) => void;
}) {
  const gt = useGT();
  const workspaceKey = JSON.stringify([props.environmentId, props.cwd]);
  const [search, setSearch] = useState({ workspaceKey, query: "" });
  const searchQuery = search.workspaceKey === workspaceKey ? search.query : "";
  const setSearchQuery = (query: string) => setSearch({ workspaceKey, query });
  const { themeAppearance: highlightTheme } = useAppearancePreferences();
  const fileAccess = useFileAccess(props.environmentId);
  const { canReadFiles } = fileAccess;
  const { tree, view, isPending, error } = useCheckoutTree({
    hostId: props.environmentId,
    cwd: canReadFiles ? props.cwd : null,
    searchQuery,
    otherFolders: props.otherFolders,
  });
  const handlePreviewFile = (relativePath: string) => {
    preloadWorkspaceFileContents({
      cwd: props.cwd,
      hostId: props.environmentId,
      relativePath,
      theme: highlightTheme,
    });
  };
  const fileTree = (
    <FileTreeBrowser
      key={workspaceKey}
      cwd={props.cwd}
      tree={tree}
      view={view}
      error={
        canReadFiles
          ? error
          : fileAccess.isPending
            ? null
            : fileAccess.isHostReady
              ? gt("This connection cannot read host files.")
              : gt("Reconnect to this environment and try again.")
      }
      isPending={fileAccess.isPending || isPending}
      searchQuery={searchQuery}
      selectedPath={props.selectedPath ?? view.selectedPath}
      onPreviewFile={handlePreviewFile}
      onSelectFile={(path) => {
        tree?.select(path);
        props.onSelectFile(path);
      }}
      onOpenFileInNewScreen={props.onOpenFileInNewScreen}
    />
  );

  return (
    <SheetPane>
      <AppBar
        title={gt("Files", { $context: "screen title, workspace files" })}
        subtitle={props.projectName}
        search={{
          value: searchQuery,
          onChangeText: setSearchQuery,
          placeholder: gt("Search files"),
        }}
        refresh={{ accessibilityLabel: gt("Refresh files"), onPress: () => void tree?.refresh() }}
      />
      <ScreenContent insetHorizontal>{fileTree}</ScreenContent>
    </SheetPane>
  );
}
