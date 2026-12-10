import { SessionCardRenderer } from "../../solus/session-feed";
import { ConversationCard } from "../../solus/ConversationCard";
import { ThreadMcpApp } from "@solus-mobile/features/threads/ThreadMcpApp";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import {
  CommonActions,
  StackActions,
  useNavigation,
  useRoute,
  type StaticScreenProps,
} from "@react-navigation/native";
import { memo, useCallback, useEffect, useState, type ReactNode } from "react";
import { useDraftShareImport } from "../sharing/useDraftShareImport";
import { View } from "react-native";
import { DraftWorkspaceControls } from "../../solus/DraftWorkspaceControls";
import { AppProvider } from "@solus-mobile/app/app-context";
import { useGT } from "gt-react-native";
import { solus } from "../../solus/runtime";
import { useThreadSession } from "../../solus/use-thread-session";
import { useAndroidWorkspaceBack } from "../layout/workspace/useAndroidWorkspaceNavigation";
import { useThreadScreenData } from "../../solus/use-thread-screen-data";
import { useCheckoutGitControls } from "../../solus/CheckoutGit";
import { useMcpProjectMenu } from "../../solus/use-mcp-project-menu";
import { useContinueOnHostAction } from "./useContinueOnHostAction";
import { isChat } from "@solus/contracts/chat";
import { useSessionHasRunningServers } from "../running-servers/use-session-has-running-servers";
import { MissingWorkspaceCard } from "./ThreadWorkspaceSheet";
import { useCanMoveSessionWorkspace, useSessionWorkspace } from "../../solus/session-workspace";
import { useDeferredMount } from "../../solus/use-deferred-mount";
import type { AppBarMenu } from "../../components/ui/AppBar.types";
import { ThreadHeader, ThreadNavigationHeader } from "./ThreadHeader";
import { DraftContextControls, DraftEnvironmentControl } from "./DraftEnvironmentControl";
import { draftHeroContent, SHORT_DRAFT_VIEWPORT_HEIGHT } from "./NewTaskHero";
import { TurnDiffReader } from "../../solus/turn-diff-context";
import { Inspector, useAdaptiveWorkspaceLayout } from "../layout/AdaptiveWorkspaceLayout";
import { ThreadScreenBinding, ThreadScreenHost } from "./ThreadScreenHost";
import { InspectorContentScope, ThreadInspectorPreview } from "./thread-inspector-preview";
import { ThreadInspectorHeader, type ThreadInspectorPresentation } from "./thread-inspector-header";
import { ThreadFileNavigatorPane } from "../files/thread-file-navigator-pane";
import { GitOverviewSheet } from "./git/GitOverviewSheet";
import { InspectorSheetContext } from "../layout/workspace-inspector-sheet";
import type { ThreadInspectorMode, ThreadInspectorTarget } from "./thread-inspector-navigation";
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

function renderSessionCard(store: ConversationStore, id: string, appOnly?: boolean) {
  return appOnly ? (
    <ThreadMcpApp store={store} id={id} />
  ) : (
    <ConversationCard key={id} store={store} id={id} />
  );
}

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
      <SessionCardRenderer value={renderSessionCard}>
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
      </SessionCardRenderer>
    </AppProvider>
  );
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
  const { binding, draft, header, sessionFolders } = useThreadScreenData(session, flowKey);
  const screenBinding = importingShare ? { ...binding, canOperateThread: false } : binding;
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
  const canMoveWorkspace = useCanMoveSessionWorkspace(binding.environmentId, session.id) &&
    !draft && !route.inspectorPresentation && binding.selectedThread.archivedAt === null;
  const workspaceTarget = { environmentId: binding.environmentId, threadId: binding.selectedThread.id };
  const workspace = useSessionWorkspace(binding.environmentId, chromeReady && canMoveWorkspace && !binding.activeThreadBusy
    ? { sessionId: session.id, cwd: header.cwd, status: binding.selectedThread.runtime?.status }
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
                        environmentId={binding.environmentId}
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
        {...screenBinding}
        layoutVariant={layout.variant}
        workspaceMissing={!!missingWorkspace}
        composerCards={missingWorkspace ? (
          <>
            {screenBinding.composerCards}
            <MissingWorkspaceCard target={workspaceTarget} path={missingWorkspace.cwd}
              checking={workspace.isPending} busy={missingWorkspace.busy} check={workspace.refresh} />
          </>
        ) : screenBinding.composerCards}
        draftMode={
          draft
            ? {
                editorRef: draft.editorRef,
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
          ) : !header.cwd || header.cwd === "~" || isChat(header.cwd) ? (
            <ThreadNavigationHeader
              {...header}
              actions={continueAction ? [continueAction] : undefined}
              menus={workspaceMenu ? [workspaceMenu] : undefined}
              onReturnToThread={route.onReturnToThread}
              onOpenRunningServers={onOpenRunningServers}
            />
          ) : (
            <ProjectThreadHeader
              {...header}
              hostId={session.hostId}
              chromeReady={chromeReady}
              inspectorMode={mode}
              onFiles={openFilesInspector}
              onGit={draft ? undefined : openGitInspector}
              continueAction={continueAction}
              workspaceMenu={workspaceMenu}
              onReturnToThread={route.onReturnToThread}
              onOpenRunningServers={onOpenRunningServers}
            />
          )
        }
      />
    </>
  );
}

const ProjectThreadHeader = memo(function ProjectThreadHeader(
  props: ReturnType<typeof useThreadScreenData>["header"] & {
    hostId: string;
    chromeReady: boolean;
    workspaceMenu?: AppBarMenu | null;
    inspectorMode: ThreadInspectorMode | null;
    onFiles: () => void;
    onGit?: (() => void) | undefined;
    continueAction: ReturnType<typeof useContinueOnHostAction>;
    onReturnToThread?: () => void;
    onOpenRunningServers?: () => void;
  },
) {
  const gitControls = useCheckoutGitControls(props.controller, props.cwd, props.draft, props.chromeReady);
  const mcpMenu = useMcpProjectMenu(props.hostId, props.solusProjectId, props.projectRoot, props.chromeReady);
  return (
    <ThreadHeader
      {...props}
      mcpMenu={mcpMenu}
      hasThreadCwd
      gitControls={{ ...gitControls, draftKey: props.draftKey, onOpenGitInspector: props.onGit }}
      onOpenFilesInspector={props.onFiles}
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
