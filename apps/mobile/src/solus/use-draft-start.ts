import { useEffect, useSyncExternalStore } from "react";
import { useListened } from "@solus-mobile/app/app-context";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { EnvironmentId } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";

import { useWorktreeRepositoryChoices } from "../state/use-worktree-repository-choices";
import { readFolderCodebases } from "./codebase-folders";
import { solus } from "./runtime";
import { draftCodebase, resolveWorktreeRepositories } from "./session-repositories";

export function useDraftStart(store: ConversationStore) {
  const { controller } = store;
  const messages = useMessages();
  const meta = useSyncExternalStore(store.meta.subscribe, store.metaSnapshotOf);
  const hostId = controller.hostId;
  const canChoose = meta.runOptions.canChooseStart;
  const projectDirectory = meta.run.projectDirectory;
  const codebases = useListened(solus.codebases.changes, () =>
    readFolderCodebases(hostId, projectDirectory),
  );
  const pickedId = meta.run.isCodebasePicked ? meta.run.codebaseId : null;
  const isPickRemoved = useListened(solus.codebases.changes, () =>
    pickedId !== null && (solus.codebases.isDeleted(pickedId) ||
      (solus.codebases.codebaseOf(pickedId) !== undefined &&
        !readFolderCodebases(hostId, projectDirectory).some((codebase) => codebase.id === pickedId))),
  );
  const codebase = draftCodebase({
    codebases,
    isPicked: meta.run.isCodebasePicked,
    codebaseId: meta.run.codebaseId,
  });
  const { automatic } = codebase;
  useEffect(() => {
    if (canChoose) controller.followFolderCodebase(automatic, isPickRemoved);
  }, [automatic, canChoose, controller, isPickRemoved]);
  const choices = useWorktreeRepositoryChoices(
    canChoose && codebase.codebaseId !== null
      ? {
          environmentId: EnvironmentId.make(hostId),
          workspaceRoot: projectDirectory,
          codebaseId: codebase.codebaseId,
        }
      : null,
  );
  const selection = resolveWorktreeRepositories(
    { repositories: choices.repositories, chosen: meta.run.worktreeRepositories },
    messages,
  );
  return { meta, codebase, choices, selection };
}
