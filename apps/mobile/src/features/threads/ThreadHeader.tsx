import { useGT, useMessages } from "gt-react-native";

import { AppBar } from "../../components/ui/AppBar";
import type { AppBarAction, AppBarMenu, AppBarMenuItem } from "../../components/ui/AppBar.types";
import {
  useAdaptiveWorkspaceLayout,
  useWorkspacePaneState,
} from "../layout/AdaptiveWorkspaceLayout";
import type { ThreadInspectorMode } from "./thread-inspector-navigation";
import { useWorkspaceBackNavigation } from "../layout/workspace/useAndroidWorkspaceNavigation";
import {
  threadTerminalMenu,
  useThreadGitMenuDefinition,
  type ThreadGitControlsProps,
  type ThreadGitMenuProps,
} from "./ThreadGitControls";

export function ThreadHeader(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly gitControls: ThreadGitControlsProps | (ThreadGitMenuProps & { readonly canOpenFiles: boolean });
  readonly onReturnToThread?: () => void;
  readonly onOpenRunningServers?: () => void;
  readonly draft?: boolean;
  readonly hasThreadCwd: boolean;
  readonly inspectorMode: ThreadInspectorMode | null;
  readonly onOpenFilesInspector: () => void;
  readonly workspaceMenu?: AppBarMenu | null;
  readonly mcpMenu?: AppBarMenu | null;
  readonly continueAction?: AppBarAction | null;
}) {
  const gt = useGT();
  const m = useMessages();
  const { toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const { panes } = useWorkspacePaneState();
  const gitMenu = useThreadGitMenuDefinition(props.gitControls);
  const terminalMenu = "canOpenTerminal" in props.gitControls ? threadTerminalMenu(props.gitControls, m) : null;
  const filesVisible = props.inspectorMode === "files" && panes.auxiliaryPaneVisible;
  const fileActions: AppBarAction[] = props.hasThreadCwd && props.gitControls.canOpenFiles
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
  const menus = [gitMenu, terminalMenu, props.mcpMenu ?? null, props.workspaceMenu ?? null].filter((menu): menu is AppBarMenu => menu !== null);

  return (
    <ThreadNavigationHeader
      {...props}
      actions={actions}
      menus={menus.length > 0 ? [overflowMenu(gt("More actions"), menus)] : []}
    />
  );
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

export function ThreadNavigationHeader(props: {
  readonly title: string;
  readonly subtitle: string;
  readonly draft?: boolean;
  readonly onReturnToThread?: () => void;
  readonly onOpenRunningServers?: () => void;
  readonly actions?: AppBarAction[];
  readonly menus?: AppBarMenu[];
}) {
  const gt = useGT();
  const goBack = useWorkspaceBackNavigation();
  const { startNewTask } = useAdaptiveWorkspaceLayout();
  const runningServersItem: AppBarMenuItem | null = props.onOpenRunningServers
    ? {
        id: "running-servers",
        title: gt("Running servers"),
        icon: "server.rack",
        onPress: props.onOpenRunningServers,
      }
    : null;
  const existingMenus = props.menus ?? [];
  const existingOverflow =
    existingMenus.length === 1 && existingMenus[0]?.icon === "ellipsis" ? existingMenus[0] : null;
  const menus =
    existingOverflow !== null
      ? [
          runningServersItem
            ? { ...existingOverflow, items: [...existingOverflow.items, runningServersItem] }
            : existingOverflow,
        ]
      : existingMenus.length > 0
        ? [overflowMenu(gt("More actions"), existingMenus, runningServersItem ? [runningServersItem] : [])]
        : props.menus;
  const actions =
    runningServersItem && existingMenus.length === 0
      ? [
          ...(props.actions ?? []),
          {
            accessibilityLabel: gt("Running servers"),
            icon: "server.rack" as const,
            onPress: runningServersItem.onPress,
          },
        ]
      : props.actions;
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
