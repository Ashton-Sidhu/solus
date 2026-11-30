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
import type { DraftCodebase } from "./session-repositories";
import { useDraftStart } from "./use-draft-start";

/**
 * The base that a new worktree of a plain project folder names. The host
 * needs a base for each new worktree. No repository has a branch with this
 * name, so each repository starts from its own default branch: the control
 * says "Default branches" (docs/plans/codebases.md §7).
 */
const REPOSITORY_DEFAULTS_BASE = "HEAD";

/** The codebase of the new thread. It shows only when more than one codebase holds the folder: one codebase needs no choice. */
function CodebaseControl(props: {
  readonly codebase: DraftCodebase;
  readonly onChoose: (codebaseId: string | null) => void;
  readonly disabled: boolean;
}) {
  const gt = useGT();
  const { codebase, onChoose } = props;
  if (codebase.options.length < 2) return null;
  const selected = codebase.options.find((option) => option.id === codebase.codebaseId);
  const label = codebase.needsChoice
    ? gt("Choose codebase")
    : (selected?.name ?? gt("No codebase"));
  const accessibilityLabel = gt("Codebase: {codebase}", { codebase: label });
  const control = (
    <ComposerInlineControl
      accessibilityLabel={accessibilityLabel}
      chevronDirection="right"
      disabled={props.disabled}
      icon="folder"
      label={label}
      maxWidth="100%"
      static
      {...(codebase.needsChoice ? { tone: "warning" as const } : {})}
    />
  );
  return (
    <View className="min-w-0 shrink">
      {props.disabled ? control : (
        <Menu
          accessibilityLabel={accessibilityLabel}
          title={gt("Codebase")}
          actions={[
            ...codebase.options.map((option) => ({
              id: `codebase:${option.id}`,
              title: option.name,
              state: option.id === codebase.codebaseId ? ("on" as const) : ("off" as const),
            })),
            {
              id: "none",
              title: gt("No codebase"),
              state: !codebase.needsChoice && codebase.codebaseId === null ? "on" : "off",
            },
          ]}
          onPressAction={({ nativeEvent: { event } }) => {
            if (event === "none") onChoose(null);
            else {
              const option = codebase.options.find(({ id }) => `codebase:${id}` === event);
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

/**
 * T3's workspace controls of a new thread (`NewTaskDraftScreen`), for a Solus
 * draft: the codebase, the checkout or a new worktree, the repositories of
 * the new worktree, and the branch. Each control writes the start of the run
 * (`ConversationController`), which the first prompt sends.
 */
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
  const { meta, codebase, choices, selection } = useDraftStart(props.store);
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
  const chooseCodebase = (codebaseId: string | null) => {
    controller.chooseCodebase(codebaseId);
    if (props.draftKey && controller.canChooseStart) {
      retargetNewTaskDraft(props.draftKey, {
        environmentId: EnvironmentId.make(hostId),
        projectId: ProjectId.make(meta.run.projectDirectory),
        codebaseId,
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
        <CodebaseControl codebase={codebase} onChoose={chooseCodebase} disabled={props.disabled} />
      </NewTaskWorkspaceControls>
    </View>
  );
}
