import type { SessionFolder } from "@solus/contracts/codebases";
import type { CodebaseHostMembers } from "@solus-mobile/features/codebases/codebases";

export function composerOtherFolders(input: {
  readonly isDraft: boolean;
  readonly sessionFolders: readonly SessionFolder[];
  readonly draftCodebase: readonly CodebaseHostMembers[];
  readonly hostId: string | null;
}): string[] {
  if (!input.isDraft) {
    return input.sessionFolders.filter((folder) => folder.granted).map((folder) => folder.path);
  }
  const group = input.hostId
    ? input.draftCodebase.find((each) => each.hostId === input.hostId)
    : undefined;
  return group ? group.roots.map(({ root }) => root.path) : [];
}
