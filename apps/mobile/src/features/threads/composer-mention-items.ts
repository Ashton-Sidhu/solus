import type { SessionRow } from "@solus-mobile/features/sessions/session-row";
import { nameSearchFilter } from "@solus/client-core/composer-name-search";
import type { GitRepositoryRow } from "@solus/client-core/git-repositories";
import { exactNameMatchesFirst } from "@solus/client-core/exact-name-match";
import { hostPathBaseName } from "@solus/contracts/host-path";
import { foldSearchQuery } from "@solus-mobile/lib/shared/paletteSearch";

import type { ComposerCommandItem } from "./ComposerCommandPopover";
import { rankSessionSearch } from "./threadListV2";

const SESSION_RESULT_LIMIT = 5;
const REPOSITORY_RESULT_LIMIT = 5;

export function matchSessionItems(input: {
  readonly rows: readonly SessionRow[];
  readonly hostId: string;
  readonly sessionId: string | null;
  readonly query: string;
  readonly now: number;
  readonly description: string;
}): ComposerCommandItem[] {
  const isNamed = nameSearchFilter(input.query);
  const candidates = input.rows.filter(
    (row) =>
      row.hostId === input.hostId &&
      row.sessionId !== input.sessionId &&
      row.view?.archivedAt == null &&
      !row.record.parentSessionId &&
      !row.record.delegation &&
      isNamed(row.title),
  );
  return (rankSessionSearch(candidates, input.query, input.now) ?? [])
    .slice(0, SESSION_RESULT_LIMIT)
    .map((row) => ({
      id: `session:${row.key}`,
      type: "session",
      hostId: row.hostId,
      sessionId: row.sessionId,
      label: row.title,
      description: input.description,
    }));
}

export function matchRepositoryItems(input: {
  readonly repositories: readonly Pick<GitRepositoryRow, "name" | "path">[];
  readonly query: string;
}): ComposerCommandItem[] {
  const query = foldSearchQuery(input.query);
  if (query.length === 0) return [];
  const isNamed = nameSearchFilter(input.query);
  const matches = input.repositories.filter(
    ({ name, path }) =>
      isNamed(name, path) &&
      (foldSearchQuery(name).includes(query) || foldSearchQuery(path).includes(query)),
  );
  return exactNameMatchesFirst(matches, input.query, ({ name, path }) => [name, hostPathBaseName(path)])
    .slice(0, REPOSITORY_RESULT_LIMIT)
    .map(({ name, path }) => ({
      id: `folder:${path}`,
      type: "path",
      path,
      kind: "directory",
      projectFolder: true,
      label: name,
      description: path,
    }));
}
