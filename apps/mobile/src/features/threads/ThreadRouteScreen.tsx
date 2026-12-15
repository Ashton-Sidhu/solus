import {
  CommonActions,
  StackActions,
  useNavigation,
  useRoute,
  type StaticScreenProps,
} from "@react-navigation/native";
import { memo, useCallback, useEffect, useState, type ReactNode } from "react";
import { useDraftShareImport } from "../sharing/useDraftShareImport";
import { DraftWorkspaceControls } from "./DraftWorkspaceControls";
import { AppProvider, useListened } from "@solus-mobile/app/app-context";
import { useGT } from "gt-react-native";
import { solus } from "../../runtime";
import { useThreadSession } from "./use-thread-session";
import { useAndroidWorkspaceBack } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { useSessionRoute } from "./use-session-route";
import { useCheckoutGitControls } from "./git/CheckoutGit";
import { useMcpProjectMenu } from "./use-mcp-project-menu";
import { useContinueOnHostAction } from "./useContinueOnHostAction";
import { isChat, NEW_CHAT_DIRECTORY } from "@solus/contracts/chat";
import { isSessionBusyStatus } from "@solus/contracts/types";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { selectStatus } from "@solus-mobile/features/conversation/meta-answers";
import { useSessionArchived } from "./session-screen-answers";
import { useSessionHasRunningServers } from "../running-servers/use-session-has-running-servers";
import { MissingWorkspaceCard } from "./ThreadWorkspaceSheet";
import { useCanMoveSessionWorkspace, useSessionWorkspace } from "./session-workspace";
import { useDeferredMount } from "./use-deferred-mount";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { ThreadHeader, ThreadNavigationHeader, type ThreadHeaderActions } from "./ThreadHeader";
import { DraftContextControls, DraftEnvironmentControl } from "./DraftEnvironmentControl";
import { draftHeroContent, SHORT_DRAFT_VIEWPORT_HEIGHT } from "./NewTaskHero";
import { TurnDiffReader } from "./turn-diff-context";
import { Inspector, useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import { ThreadScreenBinding, ThreadScreenHost } from "./ThreadScreenHost";
import { InspectorContentScope, ThreadInspectorPreview } from "./thread-inspector-preview";
import { ThreadInspectorHeader, type ThreadInspectorPresentation } from "./thread-inspector-header";
import { useFileAccess } from "../files/useFileAccess";
import { ThreadFileNavigatorPane } from "../files/thread-file-navigator-pane";
import { GitOverviewSheet } from "./git/GitOverviewSheet";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import type { ThreadInspectorTarget } from "./thread-inspector-navigation";
import { submittedThreadParams, type NewTaskDraftRouteParams } from "./thread-route-state";
import {
  InspectorHeaderShownContext,
  OpeningThreadLoadingScreen,
  ThreadUnavailableScreen,
} from "./ThreadRouteStateScreens";

type ThreadRouteScreenRouteProps = StaticScreenProps<{
  readonly environmentId?: string;
  readonly threadId?: string;
  readonly draft?: NewTaskDraftRouteParams;
  readonly inspector?: ThreadInspectorTarget;
  readonly prompt?: string | string[];
}>;

interface ThreadRouteScreenProps extends ThreadRouteScreenRouteProps {
  readonly inspectorPresentation?: ThreadInspectorPresentation;
  readonly onReturnToThread?: () => void;
  readonly renderInspector?: () => ReactNode;
}

export function ThreadRouteScreen(props: ThreadRouteScreenProps) {
  const draft = props.route.params?.draft;
  const navigation = useNavigation();
  const needsProject = !!draft && (!draft.environmentId || !draft.projectId);
  useEffect(() => {
    if (needsProject)
      navigation.dispatch(
        StackActions.replace("NewTaskProject", {
          draftId: draft?.draftId,
          incomingShareId: draft?.incomingShareId,
        }),
      );
  }, [needsProject, navigation, draft]);
  if (needsProject)
    return (
      <ThreadScreenHost>
        <OpeningThreadLoadingScreen />
      </ThreadScreenHost>
    );
  return <ThreadRouteContent {...props} />;
}

type ReadySession = Extract<ReturnType<typeof useThreadSession>, { kind: "ready" }>;

function ThreadRouteContent(props: ThreadRouteScreenProps) {
  const session = useThreadSession(props.route.params ?? {});
  const route = props.route.params;
  const navigation = useNavigation();
  const goBack = useAndroidWorkspaceBack();
  const gt = useGT();
  const savedHost =
    session.kind === "ready" && session.isDraft && session.saved ? session.hostId : null;
  const savedThread = session.kind === "ready" ? session.id : null;
  useEffect(() => {
    if (savedHost && savedThread)
      navigation.dispatch(CommonActions.setParams(submittedThreadParams(savedHost, savedThread)));
  }, [savedHost, savedThread, navigation]);

  return (
    <AppProvider app={solus}>
      <TurnDiffReader.Provider value={session.kind === "ready" ? session.readTurnDiff : null}>
        {session.kind !== "ready" &&
        (route?.inspector || props.renderInspector) &&
        !props.inspectorPresentation ? (
          <Inspector
            revealKey={JSON.stringify([route?.environmentId, route?.threadId, route?.inspector])}
            content={{
              active: "files",
              resetKeys: [route?.environmentId, route?.threadId],
              panes: [
                {
                  key: "files",
                  render: () =>
                    route?.inspector ? (
                      <ThreadInspectorPreview
                        target={route.inspector}
                        renderThread={(thread) => <ThreadRouteScreen {...thread} />}
                        onClose={() =>
                          navigation.dispatch(CommonActions.setParams({ inspector: undefined }))
                        }
                        onOpen={(inspector) =>
                          navigation.dispatch(CommonActions.setParams({ inspector }))
                        }
                      />
                    ) : (
                      props.renderInspector?.()
                    ),
                },
              ],
            }}
          />
        ) : null}
        <ThreadScreenHost>
          {session.kind === "ready" ? (
            <ThreadContent
              key={JSON.stringify([session.hostId, session.id])}
              session={session}
              route={props}
            />
          ) : (
            <InspectorHeaderShownContext value={props.inspectorPresentation !== undefined}>
              {props.inspectorPresentation ? (
                <ThreadInspectorHeader title={gt("Thread")} {...props.inspectorPresentation} />
              ) : null}
              {session.kind === "loading" ? (
                <OpeningThreadLoadingScreen />
              ) : (
                <ThreadUnavailableScreen
                  detail={session.detail}
                  actionLabel={
                    session.recovery?.kind === "reconnect"
                      ? gt("Reconnect environment")
                      : session.recovery?.kind === "retry"
                        ? gt("Try again")
                        : session.hostId
                          ? gt("Back to sessions")
                          : gt("Connect an environment")
                  }
                  onAction={
                    session.recovery?.run ??
                    (session.hostId
                      ? goBack
                      : () => navigation.navigate("SettingsEnvironmentNew"))
                  }
                />
              )}
            </InspectorHeaderShownContext>
          )}
        </ThreadScreenHost>
      </TurnDiffReader.Provider>
    </AppProvider>
  );
}

function useSessionTools(hostId: string, cwd: string, draft: boolean, chromeReady: boolean) {
  const { canReadFiles } = useFileAccess(hostId);
  const mayUseHost = useListened(solus.connections.changes, () => solus.connections.may(hostId, "host.use"));
  const hasProjectMenu = !!cwd && cwd !== "~" && !isChat(cwd);
  const inChat = !draft && isChat(cwd) && cwd !== NEW_CHAT_DIRECTORY;
  const canOpenFiles = canReadFiles && (hasProjectMenu || inChat);
  const canOpenBrowser = chromeReady && mayUseHost;
  const sessionTour = canOpenBrowser && (hasProjectMenu || inChat) ? { withoutProject: inChat, canOpenFiles } : undefined;
  return { hasProjectMenu, canOpenFiles, canOpenBrowser, sessionTour };
}

function ThreadContent({
  session,
  route,
}: {
  session: ReadySession;
  route: ThreadRouteScreenProps;
}) {
  const currentRoute = useRoute();
  const { flowKey, importingShare } = useDraftShareImport(currentRoute, session);
  const { inputKey, contentPresentation, draft, header, sessionFolders } = useSessionRoute(session);
  const navigation = useNavigation();
  const { layout, showInspector, toggleAuxiliaryPane } = useAdaptiveWorkspaceLayout();
  const [chosenMode, setChosenMode] = useState<"files" | "git" | "route" | null>(null);
  const target = route.route.params?.inspector;
  const selectedMode = chosenMode ?? (route.renderInspector ? "route" : null);
  const mode = route.inspectorPresentation
    ? null
    : target
      ? "preview"
      : selectedMode === "route" && !route.renderInspector
        ? null
        : selectedMode === "files" && !header.cwd
          ? null
          : selectedMode;
  const location = {
    environmentId: session.hostId,
    threadId: session.id,
    cwd: header.cwd,
    projectName: header.projectName,
  };
  const openInspector = useCallback((next: "files" | "git") => {
    navigation.dispatch(CommonActions.setParams({ inspector: undefined }));
    setChosenMode(next === "files" && route.renderInspector ? "route" : next);
    showInspector();
  }, [navigation, route.renderInspector, showInspector]);
  const openFilesInspector = useCallback(() => openInspector("files"), [openInspector]);
  const openGitInspector = useCallback(() => openInspector("git"), [openInspector]);
  const selectFile = (path: string) => {
    const params = { ...location, path: path.split("/").filter(Boolean) };
    if (draft) navigation.navigate("NewTaskFile", params);
    else navigation.navigate("ThreadFile", params);
  };
  const gt = useGT();
  const chromeReady = useDeferredMount(!draft && !route.inspectorPresentation, `${session.hostId}\0${session.id}`);
  const archived = useSessionArchived(session.hostId, session.id);
  const status = useConversationMeta(session.store, selectStatus);
  const canMoveWorkspace = useCanMoveSessionWorkspace(session.hostId, session.id) &&
    !draft && !route.inspectorPresentation && !archived;
  const workspaceTarget = { environmentId: session.hostId, threadId: session.id };
  const workspace = useSessionWorkspace(session.hostId, chromeReady && canMoveWorkspace && !isSessionBusyStatus(status)
    ? { sessionId: session.id, cwd: header.cwd, status }
    : null);
  const missingWorkspace = workspace.data?.missing && workspace.data.cwd === header.cwd ? workspace.data : null;
  const workspaceMenu: AppBarMenu | null = canMoveWorkspace ? {
    title: gt("Workspace"),
    icon: "folder",
    items: [{
      id: "move-session",
      title: gt("Move to project…"),
      icon: "folder",
      onPress: () => navigation.navigate("ThreadWorkspace", workspaceTarget),
    }],
  } : null;
  const hasServers = useSessionHasRunningServers(
    session.hostId,
    session.id,
    header.cwd,
    sessionFolders,
    chromeReady && !draft && !route.inspectorPresentation,
  );
  const continueAction = useContinueOnHostAction(
    session.hostId,
    session.id,
    !!draft || !!route.inspectorPresentation,
  );
  const onOpenRunningServers = hasServers
    ? () =>
        navigation.navigate("ThreadRunningServers", {
          environmentId: session.hostId,
          threadId: session.id,
        })
    : undefined;
  const tools = useSessionTools(session.hostId, header.cwd, !!draft, chromeReady);
  const headerActions: ThreadHeaderActions = {
    inspectorMode: mode,
    onOpenFilesInspector: tools.canOpenFiles ? openFilesInspector : undefined,
    onOpenBrowser: tools.canOpenBrowser ? () => navigation.navigate("ThreadBrowserPreview", workspaceTarget) : undefined,
    continueAction,
    onReturnToThread: route.onReturnToThread,
    onOpenRunningServers,
  };
  const environmentControl = draft ? (
    <DraftEnvironmentControl
      connectionState={draft.connectionState}
      label={draft.environmentLabel}
      machineKind="server"
      disabled={draft.disabled}
      onChooseEnvironment={draft.chooseEnvironment}
    />
  ) : null;
  return (
    <>
      {mode && (
        <Inspector
          revealKey={target ? JSON.stringify([session.hostId, session.id, target]) : undefined}
          content={{
            active: mode,
            resetKeys: [session.hostId, session.id, header.cwd],
            panes: [
              ...(target
                ? [
                    {
                      key: "preview",
                      render: () => (
                        <ThreadInspectorPreview
                          target={target}
                          renderThread={(thread) => <ThreadRouteScreen {...thread} />}
                          onClose={() => {
                            navigation.dispatch(CommonActions.setParams({ inspector: undefined }));
                            toggleAuxiliaryPane();
                          }}
                          onOpen={(inspector) =>
                            navigation.dispatch(CommonActions.setParams({ inspector }))
                          }
                        />
                      ),
                    },
                  ]
                : []),
              {
                key: "files",
                prewarm: true,
                render: () => (
                  <InspectorSheetContext.Consumer>
                    {(close) => (
                      <ThreadFileNavigatorPane
                        cwd={header.cwd}
                        environmentId={session.hostId}
                        projectName={header.projectName}
                        selectedPath={null}
                        onSelectFile={(path) =>
                          close ? close(() => selectFile(path)) : selectFile(path)
                        }
                      />
                    )}
                  </InspectorSheetContext.Consumer>
                ),
              },
              ...(!draft
                ? [
                    {
                      key: "git",
                      prewarm: true,
                      render: () => (
                        <GitOverviewSheet presentation="inspector" route={{ params: location }} />
                      ),
                    },
                  ]
                : []),
              ...(route.renderInspector ? [{ key: "route", render: route.renderInspector }] : []),
            ],
          }}
        />
      )}
      <ThreadScreenBinding
        store={session.store}
        hostId={session.hostId}
        sessionId={session.id}
        inputKey={inputKey}
        shareFlowKey={flowKey}
        operationLocked={importingShare}
        sessionTour={mode ? undefined : tools.sessionTour}
        contentPresentation={contentPresentation}
        layoutVariant={layout.variant}
        workspaceMissing={!!missingWorkspace}
        composerCards={missingWorkspace ? (
          <MissingWorkspaceCard target={workspaceTarget} path={missingWorkspace.cwd}
            checking={workspace.isPending} busy={missingWorkspace.busy} check={workspace.refresh} />
        ) : null}
        draftMode={
          draft
            ? {
                editorRef: draft.editorRef,
                withoutProject: draft.scratch,
                interactionLocked: draft.disabled,
                sendBlockedReason: null,
                content: draftHeroContent({ ...draft, environmentControl }),
                controls: (height) => (
                  <>
                    {height < SHORT_DRAFT_VIEWPORT_HEIGHT ? (
                      <DraftContextControls
                        projectLabel={draft.scratch ? gt("No project") : draft.title}
                        projectBadge={draft.projectBadge}
                        onChooseProject={draft.chooseProject}
                        connectionState={draft.connectionState}
                        label={draft.environmentLabel}
                        machineKind="server"
                        disabled={draft.disabled}
                        onChooseEnvironment={draft.chooseEnvironment}
                      />
                    ) : null}
                    {draft.scratch ? null : (
                      <DraftWorkspaceControls
                        store={session.store}
                        disabled={draft.disabled}
                        draftKey={session.draftKey}
                        editorRef={draft.editorRef}
                      />
                    )}
                  </>
                ),
              }
            : undefined
        }
        header={
          route.inspectorPresentation ? (
            <ThreadInspectorHeader
              title={header.title || gt("Thread")}
              {...route.inspectorPresentation}
            />
          ) : !tools.hasProjectMenu ? (
            <ThreadNavigationHeader
              {...header}
              {...headerActions}
              menus={workspaceMenu ? [workspaceMenu] : undefined}
            />
          ) : (
            <ProjectThreadHeader
              {...header}
              hostId={session.hostId}
              chromeReady={chromeReady}
              {...headerActions}
              onGit={draft ? undefined : openGitInspector}
              workspaceMenu={workspaceMenu}
            />
          )
        }
      />
    </>
  );
}

const ProjectThreadHeader = memo(function ProjectThreadHeader(
  props: ReturnType<typeof useSessionRoute>["header"] & ThreadHeaderActions & {
    hostId: string;
    chromeReady: boolean;
    workspaceMenu?: AppBarMenu | null;
    onGit?: (() => void) | undefined;
  },
) {
  const gitControls = useCheckoutGitControls(props.controller, props.cwd, props.draft, props.chromeReady);
  const mcpMenu = useMcpProjectMenu(props.hostId, props.solusProjectId, props.projectRoot, props.chromeReady);
  return (
    <ThreadHeader
      {...props}
      mcpMenu={mcpMenu}
      gitControls={{ ...gitControls, draftKey: props.draftKey, onOpenGitInspector: props.onGit }}
    />
  );
});

export function FullscreenThreadRouteScreen(
  props: StaticScreenProps<{
    readonly environmentId: string;
    readonly threadId: string;
  }>,
) {
  const navigation = useNavigation();
  return (
    <InspectorContentScope>
      <ThreadRouteScreen
        route={props.route}
        inspectorPresentation={{ onClose: () => navigation.goBack() }}
      />
    </InspectorContentScope>
  );
}
