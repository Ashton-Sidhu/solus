import { useEffect, useSyncExternalStore } from "react";
import { useListened } from "@solus-mobile/app/app-context";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { EnvironmentId } from "@t3tools/contracts";
import { useMessages } from "gt-react-native";

import { useWorktreeRepositoryChoices } from "../state/use-worktree-repository-choices";
import { readFolderProjects } from "./project-folders";
import { solus } from "./runtime";
import { draftProject, resolveWorktreeRepositories } from "./session-repositories";

export function useDraftStart(store: ConversationStore) {
  const { controller } = store;
  const messages = useMessages();
  const meta = useSyncExternalStore(store.meta.subscribe, store.metaSnapshotOf);
  const hostId = controller.hostId;
  const canChoose = meta.runOptions.canChooseStart;
  const projectDirectory = meta.run.projectDirectory;
  const projects = useListened(solus.projects.changes, () =>
    readFolderProjects(hostId, projectDirectory),
  );
  const pickedId = meta.run.isProjectPicked ? meta.run.projectId : null;
  const isPickRemoved = useListened(solus.projects.changes, () =>
    pickedId !== null && (solus.projects.isDeleted(pickedId) ||
      (solus.projects.projectOf(pickedId) !== undefined &&
        !readFolderProjects(hostId, projectDirectory).some((project) => project.id === pickedId))),
  );
  const project = draftProject({
    projects,
    isPicked: meta.run.isProjectPicked,
    solusProjectId: meta.run.projectId,
  });
  const { automatic } = project;
  useEffect(() => {
    if (canChoose) controller.followFolderProject(automatic, isPickRemoved);
  }, [automatic, canChoose, controller, isPickRemoved]);
  const choices = useWorktreeRepositoryChoices(
    canChoose && project.solusProjectId !== null
      ? {
          environmentId: EnvironmentId.make(hostId),
          workspaceRoot: projectDirectory,
          solusProjectId: project.solusProjectId,
        }
      : null,
  );
  const selection = resolveWorktreeRepositories(
    { repositories: choices.repositories, chosen: meta.run.worktreeRepositories },
    messages,
  );
  return { meta, project, choices, selection };
}
