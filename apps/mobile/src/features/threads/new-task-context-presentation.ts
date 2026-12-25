import { sanitizeNewRefName } from "@solus-mobile/features/git/lib/branch-names";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

type WorkspaceMode = "local" | "worktree";

export function resolveNewTaskWorkspaceLabel(
  input: {
    readonly workspaceMode: WorkspaceMode;
    readonly worktreePath: string | null;
  },
  resolve: MessageResolver = m,
): string {
  if (input.workspaceMode === "worktree") {
    return resolve(msg("New worktree"));
  }
  return input.worktreePath ? resolve(msg("Current worktree")) : resolve(msg("Current checkout"));
}

export function filterNewTaskBranches<T extends { readonly name: string }>(
  branches: ReadonlyArray<T>,
  rawQuery: string,
): ReadonlyArray<T> {
  const query = sanitizeNewRefName(rawQuery).toLowerCase();
  return query.length === 0
    ? branches
    : branches.filter((branch) => branch.name.toLowerCase().includes(query));
}

