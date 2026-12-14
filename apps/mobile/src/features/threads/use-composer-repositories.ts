import { sessionGitRepositories } from "@solus/client-core/git-repositories";
import { isAbsoluteHostPath, sameHostPath } from "@solus/contracts/host-path";
import { taskFolderRootOf } from "@solus/contracts/projects";
import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { useConversationMeta } from "@solus-mobile/features/conversation/feed/use-feed";
import { selectProjectId, selectSessionFolders } from "@solus-mobile/features/conversation/meta-answers";
import { useMemo } from "react";

import { solus } from "../../runtime";
import { useProjectMemberFolders } from "./git/project-member-folders";

export function useComposerRepositories(input: {
  store: ConversationStore;
  hostId: string;
  sessionId: string | null;
  cwd: string | null;
  projectRoot: string;
}) {
  const { store, hostId, sessionId, cwd, projectRoot } = input;
  const projectId = useConversationMeta(store, selectProjectId);
  const folders = useConversationMeta(store, selectSessionFolders);
  const members = useProjectMemberFolders(hostId, cwd && sessionId === null ? projectId : null).folders;
  const root = sessionId ? taskFolderRootOf(cwd) : null;
  const pins = useListened(solus.repositoryPins.changes, () =>
    cwd && sessionId && !root ? solus.repositoryPins.pinsOf(hostId, sessionId) : null,
  );
  const task = useHostQuery(
    solus.git.taskFolders,
    root ? solus.git.taskFolders.key(hostId, { path: root }) : null,
  );
  const status = useHostQuery(
    solus.git.status,
    cwd && !root && isAbsoluteHostPath(cwd)
      ? solus.git.status.key(hostId, { cwd, detail: "summary" })
      : null,
  );
  const isRepository = status.data?.isRepository;
  return useMemo(() => {
    if (!cwd) return [];
    const rows = sessionGitRepositories({
      working: {
        path: cwd,
        repositoryPath: isRepository ? projectRoot || cwd : null,
        projectPath: projectRoot || cwd,
      },
      sessionFolders: sessionId ? folders : null,
      members: members ?? [],
      taskFolder: task.data,
    });
    if (!pins?.length) return rows;
    const extra = pins.filter((pin) => !rows.some((row) => sameHostPath(row.path, pin.path)));
    return [...rows, ...extra];
  }, [cwd, projectRoot, isRepository, sessionId, folders, members, task.data, pins]);
}
