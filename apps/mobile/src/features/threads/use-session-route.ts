import { useCallback, useMemo, useRef } from "react";
import { useNavigation } from "@react-navigation/native";
import { useMessages } from "gt-react-native";
import { KeyboardController } from "react-native-keyboard-controller";
import { isChat } from "@solus/contracts/chat";
import { hostPathBaseName, sameHostPath } from "@solus/contracts/host-path";
import { projectIconSourceOf } from "@solus/client-core/project-icon";
import { useListened } from "@solus-mobile/app/app-context";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import {
  selectHasPendingText,
  selectIsProjectPicked,
  selectLoadError,
  selectPhaseKind,
  selectProjectDirectory,
  selectProjectId,
  selectSessionFolders,
  selectTitle,
  selectWorkingDirectory,
} from "@solus-mobile/features/conversation/meta-answers";
import type { ComposerEditorHandle } from "../../components/ComposerEditor";
import { scopedThreadKey } from "../../lib/scopedEntities";
import { useDelayedStatus } from "../../lib/useDelayedStatus";
import { solus } from "../../runtime";
import {
  createNewTaskDraft,
  getComposerDraftSnapshot,
  setComposerDraftContext,
  setComposerDraftText,
} from "./composer-drafts";
import { useHostConnectionView, useSessionContentPresentation } from "./session-screen-answers";
import { threadSyncStatusLabel } from "./threadContentPresentation";
import { folderChoices } from "../layout/workspace/host-stores";
import { useRememberThreadProject } from "./useRememberThreadProject";

function folderBadge(hostId: string, path: string, name: string) {
  if (path === "~" || isChat(path)) return undefined;
  return { name, roots: [{ hostId, path, name }] };
}

export function useSessionRoute(
  session: {
    readonly store: ConversationStore;
    readonly draftKey?: string;
    readonly isDraft: boolean;
    readonly hostId: string;
    readonly id: string;
  },
) {
  const { store, draftKey, isDraft, hostId, id: sessionId } = session;
  const { controller } = store;
  const navigation = useNavigation();
  const resolve = useMessages();
  const workingDirectory = useConversationMeta(store, selectWorkingDirectory);
  const projectId = useConversationMeta(store, selectProjectId);
  const isProjectPicked = useConversationMeta(store, selectIsProjectPicked);
  const projectDirectory = useConversationMeta(store, selectProjectDirectory);
  const runTitle = useConversationMeta(store, selectTitle);
  const sessionFolders = useConversationMeta(store, selectSessionFolders);
  const hasPendingText = useConversationMeta(store, selectHasPendingText);
  const loadError = useConversationMeta(store, selectLoadError);
  const phaseKind = useConversationMeta(store, selectPhaseKind);
  const hasPrompt = useListened(store.feed.changes, () => store.feed.summary().hasPrompt);
  const listed = useListened(solus.threads.changes, () => solus.threads.thread(hostId, sessionId)?.record);
  const automationId = listed?.startedBy?.kind === "automation" ? listed.startedBy.automationId : undefined;
  const automationName = useListened(solus.threads.changes, () =>
    automationId === undefined ? undefined : solus.threads.openingAutomation(hostId, automationId),
  );
  const connection = useHostConnectionView(hostId);
  const showingDraft = isDraft && !hasPendingText && !hasPrompt;
  const threadKey = scopedThreadKey(hostId, sessionId);
  const inputKey = showingDraft ? draftKey ?? `draft:${threadKey}` : threadKey;
  const projectPath = listed?.cwd && sameHostPath(listed.cwd, workingDirectory)
    ? listed.projectRoot || projectDirectory
    : projectDirectory || "~";
  const folder = useListened(folderChoices.changes, () => folderChoices.choice(hostId, projectPath)?.folder);
  const folderName = folder?.folderName ?? (projectPath === "~" && connection.phase === "connected" ? "Home folder" : undefined);
  useRememberThreadProject(
    folderName === undefined ? null : { environmentId: hostId, id: projectPath, workspaceRoot: projectPath },
  );
  const activeProject = useListened(solus.projects.changes, () => {
    if (projectId) return solus.projects.projectOf(projectId);
    if (folderName === undefined && !isProjectPicked) return solus.projects.containerProjectAt(hostId, projectPath);
    return undefined;
  });
  const placeName = activeProject?.name ?? folderName ??
    (!isChat(projectPath) && projectPath !== "~" ? hostPathBaseName(projectPath) : undefined);
  const draftTitle = placeName ?? (isChat(workingDirectory) ? "No project" : workingDirectory);
  const openConnectionEditor = useCallback(() => navigation.navigate("SettingsEnvironments"), [navigation]);
  const contentPresentation = useSessionContentPresentation({
    store,
    hostId,
    showingDraft,
    onOpenConnectionEditor: openConnectionEditor,
  });
  const syncStatus = useDelayedStatus(threadKey, showingDraft || phaseKind === "ready"
    ? null
    : threadSyncStatusLabel(contentPresentation.kind, loadError !== null, resolve));
  const firstPromptEditor = useRef<ComposerEditorHandle>(null);
  const chooseDraftContext = (chooseHost: boolean) => {
    firstPromptEditor.current?.blur();
    void KeyboardController.dismiss({ animated: true });
    const meta = store.metaSnapshotOf();
    const source = meta.attachments.length || meta.uploading ? { hostId, sessionId } : undefined;
    const saved = draftKey ?? createNewTaskDraft({
      environmentId: hostId,
      projectId: projectPath,
      solusProjectId: isProjectPicked ? projectId : undefined,
    });
    if (!draftKey) {
      const draft = getComposerDraftSnapshot(inputKey);
      setComposerDraftText(saved, draft.text);
      setComposerDraftContext(saved, draft.context);
    }
    if (chooseHost)
      navigation.navigate("NewTaskEnvironment", {
        draftId: saved,
        environmentId: hostId,
        source,
        solusProjectId: projectId ?? null,
      });
    else navigation.navigate("NewTaskProject", {
      draftId: saved,
      source,
      currentProject: { hostId, path: projectDirectory, solusProjectId: projectId },
    });
  };
  const title = automationName ?? (listed ? listed.customTitle || listed.title : runTitle) ?? "";
  const subtitle = showingDraft ? "" : syncStatus ?? [placeName, connection.label].filter(Boolean).join(" · ");
  const headerDraftKey = showingDraft ? draftKey : undefined;
  const projectRoot = controller.projectRoot;
  const header = useMemo(() => ({
    controller,
    draftKey: headerDraftKey,
    cwd: workingDirectory,
    solusProjectId: projectId,
    projectRoot,
    projectName: draftTitle,
    title: title || "New session",
    subtitle,
    draft: showingDraft,
  }), [controller, headerDraftKey, workingDirectory, projectId, projectRoot, draftTitle, title, subtitle, showingDraft]);
  return {
    showingDraft,
    inputKey,
    contentPresentation,
    sessionFolders,
    header,
    draft: showingDraft
      ? {
          editorRef: firstPromptEditor,
          disabled: !controller.mayDrive,
          scratch: isChat(workingDirectory),
          title: draftTitle,
          projectBadge: activeProject
            ? projectIconSourceOf(activeProject)
            : folderBadge(hostId, projectPath, draftTitle),
          chooseProject: () => chooseDraftContext(false),
          chooseEnvironment: () => chooseDraftContext(true),
          environmentLabel: connection.label,
          connectionState: connection.phase,
        }
      : null,
  };
}
