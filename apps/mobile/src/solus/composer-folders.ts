import type { SessionFolder } from "@solus/contracts/codebases";
import type { CodebaseHostMembers } from "@solus-mobile/features/codebases/codebases";

/**
 * The folders that the composer's `@` search and the Files search read besides
 * the working directory, all on the conversation's host, as on desktop and web
 * (`docs/composer-search-scope.md`). A started session has the folders its
 * host resolved: each one granted to the agent. A draft has none yet, so it
 * reads the roots of its codebase on that host: a container root holds the
 * repositories found in it. A folder on another host is never here: each host
 * indexes only its own disk.
 */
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
