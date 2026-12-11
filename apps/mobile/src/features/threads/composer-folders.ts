import type { SessionFolder } from "@solus/contracts/projects";
import type { ProjectHostFolders } from "@solus-mobile/features/projects/projects";

export function composerOtherFolders(input: {
  readonly isDraft: boolean;
  readonly sessionFolders: readonly SessionFolder[];
  readonly draftProject: readonly ProjectHostFolders[];
  readonly hostId: string | null;
}): string[] {
  if (!input.isDraft) {
    return input.sessionFolders.filter((folder) => folder.granted).map((folder) => folder.path);
  }
  const group = input.hostId
    ? input.draftProject.find((each) => each.hostId === input.hostId)
    : undefined;
  return group ? group.roots.map(({ root }) => root.path) : [];
}
