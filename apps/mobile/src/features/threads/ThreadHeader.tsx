import { useGT } from "gt-react-native";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { useThreadGitMenuDefinition, type ThreadGitMenuProps } from "./ThreadGitControls";

export interface ThreadHeaderActions {
  readonly onReturnToThread?: () => void;
  readonly onOpenRunningServers?: () => void;
  readonly onOpenBrowser?: () => void;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector?: () => void;
  readonly continueAction?: AppBarAction | null;
}

interface ThreadNavigationProps extends ThreadHeaderActions {
  readonly title: string;
  readonly subtitle: string;
  readonly draft?: boolean;
}

export function ThreadHeader(props: ThreadNavigationProps & {
  readonly gitControls: ThreadGitMenuProps;
  readonly workspaceMenu?: AppBarMenu | null;
  readonly mcpMenu?: AppBarMenu | null;
}) {
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const menus = [gitMenu, props.mcpMenu ?? null, props.workspaceMenu ?? null].filter((menu): menu is AppBarMenu => menu !== null);
  return <ThreadNavigationHeader {...props} menus={menus} />;
}

export function overflowMenu(
  title: string,
  menus: ReadonlyArray<AppBarMenu>,
  extraItems: ReadonlyArray<AppBarMenuItem> = [],
): AppBarMenu {
  return {
    title,
    icon: "ellipsis",
    separateBackground: false,
    items: [
      ...menus.map((menu): AppBarMenuItem => ({
        id: menu.title,
        title: menu.title,
        icon: typeof menu.icon === "string" ? menu.icon : menu.icon.ios,
        items: menu.status
          ? [{ id: `${menu.title}-status`, title: menu.status, disabled: true, onPress: () => {} }, ...menu.items]
          : menu.items,
      })),
      ...extraItems,
    ],
  };
}

export function ThreadNavigationHeader(props: ThreadNavigationProps & { readonly menus?: AppBarMenu[] }) {
  const gt = useGT();
  const goBack = useWorkspaceBackNavigation();
  const { startNewTask, toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const fileActions: AppBarAction[] = props.onOpenFilesInspector
    ? [
        {
          accessibilityLabel: filesVisible ? gt("Close files") : gt("Open files"),
          icon: "folder",
          selected: filesVisible,
          separateBackground: false,
          onPress: filesVisible ? toggleAuxiliaryPane : props.onOpenFilesInspector,
        },
      ]
    : [];
  const actions = props.continueAction ? [...fileActions, props.continueAction] : fileActions;
  const items: AppBarMenuItem[] = [];
  if (props.onOpenBrowser) {
    items.push({ id: "browser", title: gt("Browser"), icon: "globe", onPress: props.onOpenBrowser });
  }
  if (props.onOpenRunningServers) {
    if (props.menus?.length || items.length) {
      items.push({ id: "running-servers", title: gt("Running servers"), icon: "server.rack", onPress: props.onOpenRunningServers });
    } else {
      actions.push({ accessibilityLabel: gt("Running servers"), icon: "server.rack", onPress: props.onOpenRunningServers });
    }
  }
  const menus = props.menus?.length || items.length ? [overflowMenu(gt("More actions"), props.menus ?? [], items)] : [];
  return (
    <AppBar
      title={props.title}
      subtitle={props.subtitle}
      onBackToList={goBack}
      onCompose={props.draft ? undefined : startNewTask}
      backInSplitView={
        props.onReturnToThread
          ? {
              accessibilityLabel: gt("Return to chat"),
              icon: "chevron.left",
              onPress: props.onReturnToThread,
            }
          : undefined
      }
      actions={actions}
      menus={menus}
      hideBottomBorder
    />
  );
}
