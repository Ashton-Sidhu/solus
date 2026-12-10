import { useNavigation } from "@react-navigation/native";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useGT, useMessages } from "gt-react-native";
import type { RefObject } from "react";
import { View } from "react-native";
import { KeyboardController } from "react-native-keyboard-controller";

import type { ComposerEditorHandle } from "../components/ComposerEditor";
import { ComposerInlineControl } from "../components/ComposerToolbar";
import { Menu } from "../components/ui/Menu";
import { NewTaskWorkspaceControls } from "../features/threads/NewTaskWorkspaceControls";
import { resolveNewTaskWorkspaceLabel } from "../features/threads/new-task-context-presentation";
import { useFolderBranch } from "./CheckoutGit";
import { checkoutBranch } from "./checkout-git";
import { EnvironmentId, ProjectId } from "@t3tools/contracts";
import { retargetNewTaskDraft } from "../state/use-composer-drafts";
import type { DraftProject } from "./session-repositories";
import { useDraftStart } from "./use-draft-start";

const REPOSITORY_DEFAULTS_BASE = "HEAD";

function ProjectControl(props: {
  readonly project: DraftProject;
  readonly onChoose: (solusProjectId: string | null) => void;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { project, onChoose } = props;
  if (project.options.length < 2) return null;
  const selected = project.options.find((option) => option.id === project.solusProjectId);
  const label = project.needsChoice
    ? gt("Choose project")
    : (selected?.name ?? gt("Only this folder"));
  const accessibilityLabel = gt("Project: {project}", { project: label });
  const control = (
    <ComposerInlineControl
      accessibilityLabel={accessibilityLabel}
      chevronDirection="right"
      disabled={props.disabled}
      icon="folder"
      label={label}
      maxWidth="100%"
      static
      {...(project.needsChoice ? { tone: "warning" as const } : {})}
    />
  );
  return (
    <View className="min-w-0 shrink">
      {props.disabled ? control : (
        <Menu
          accessibilityLabel={accessibilityLabel}
          title={gt("Project")}
          actions={[
            ...project.options.map((option) => ({
              id: `project:${option.id}`,
              title: option.name,
              state: option.id === project.solusProjectId ? ("on" as const) : ("off" as const),
            })),
            {
              id: "none",
              title: gt("Only this folder"),
              state: !project.needsChoice && project.solusProjectId === null ? "on" : "off",
            },
          ]}
          onPressAction={({ nativeEvent: { event } }) => {
            if (event === "none") onChoose(null);
            else {
              const option = project.options.find(({ id }) => `project:${id}` === event);
              if (option) onChoose(option.id);
            }
          }}
        >
          {control}
        </Menu>
      )}
    </View>
  );
}

export function DraftWorkspaceControls(props: {
  readonly store: ConversationStore;
  readonly disabled: boolean;
  readonly draftKey?: string;
  readonly editorRef: RefObject<ComposerEditorHandle | null>;
}) {
  const gt = useGT();
  const messages = useMessages();
  const navigation = useNavigation();
  const { controller } = props.store;
  const { meta, project, choices, selection } = useDraftStart(props.store);
  const hostId = controller.hostId;
  const git = useFolderBranch(
    hostId,
    meta.run.projectDirectory,
    meta.runOptions.canChooseStart,
  );
  if (!meta.runOptions.canChooseStart) return null;

  const isRepo = git.data?.isRepo ?? false;
  const branch = checkoutBranch(git.data);
  const projectBranch = branch.kind === "branch" ? branch.name : null;
  const base = meta.run.worktreeBaseBranch;
  const startsNewWorktree = base !== null;
  const workspaceMode = startsNewWorktree ? "worktree" : "local";
  const workspaceLabel = resolveNewTaskWorkspaceLabel(
    { workspaceMode, worktreePath: meta.run.checkoutWorktree },
    messages,
  );
  const route = { environmentId: hostId, threadId: controller.run.sessionId };
  const openContextPicker = (name: "NewTaskRepositories" | "NewTaskBranch") => {
    props.editorRef.current?.blur();
    void KeyboardController.dismiss({ animated: true });
    navigation.navigate(name, route);
  };
  const newWorktreeBase = projectBranch ?? REPOSITORY_DEFAULTS_BASE;
  const branchLabel =
    base ?? meta.run.checkoutBranch ?? projectBranch ??
    (branch.kind === "detached"
      ? gt("Detached HEAD")
      : git.error
        ? gt("Git unavailable")
        : gt("Loading branches…"));
  const chooseProject = (solusProjectId: string | null) => {
    controller.chooseProject(solusProjectId);
    if (props.draftKey && controller.canChooseStart) {
      retargetNewTaskDraft(props.draftKey, {
        environmentId: EnvironmentId.make(hostId),
        projectId: ProjectId.make(meta.run.projectDirectory),
        solusProjectId,
      });
    }
  };

  return (
    <View className="pb-1">
      <NewTaskWorkspaceControls
        workspaceMode={workspaceMode}
        worktreePath={meta.run.checkoutWorktree}
        workspaceLabel={workspaceLabel}
        canToggleWorkspace={branch.kind !== "unknown" && (isRepo || choices.tracksGitRepositories)}
        disabled={props.disabled}
        isGitRepo={isRepo}
        branchLabel={branch.kind === "no-repository" ? undefined : branchLabel}
        repositorySelection={(choices.choices?.length ?? 0) > 0 ? selection : undefined}
        onToggleWorkspace={() => controller.chooseWorktreeBase(startsNewWorktree ? null : newWorktreeBase)}
        onChooseRepositories={() => openContextPicker("NewTaskRepositories")}
        onChooseBranch={() => openContextPicker("NewTaskBranch")}
      >
        <ProjectControl project={project} onChoose={chooseProject} disabled={props.disabled} />
      </NewTaskWorkspaceControls>
    </View>
  );
}
