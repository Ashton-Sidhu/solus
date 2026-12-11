import { sameHostPath } from "@solus/contracts/host-path";
import type { FileMatch } from "@solus/contracts/types";
import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { useMemo, useState } from "react";

import { solus } from "../../runtime";
import { useSearchFolders } from "./use-session-controller";
import { useDebouncedValue } from "../files/useDebouncedValue";

const SEARCH_DEBOUNCE_MS = 200;
const SEARCH_LIMIT = 20;
const SEARCH_QUERY_MAX_LENGTH = 256;
const NO_MATCHES: readonly FileMatch[] = [];

interface ComposerPathMatch {
  readonly path: string;
  readonly kind: "file" | "directory";
  readonly label?: string;
}

function searchRoots(cwd: string | null, otherFolders: string): string[] | null {
  if (cwd === null) return null;
  const roots = [cwd];
  for (const folder of otherFolders ? otherFolders.split("\0") : []) {
    if (!roots.some((root) => sameHostPath(root, folder))) roots.push(folder);
  }
  return roots;
}

function searchText(query: string): string {
  return query.slice(0, SEARCH_QUERY_MAX_LENGTH).replace(/[\uD800-\uDBFF]$/, "");
}

export function useComposerPathSearch(target: {
  readonly environmentId: string | null;
  readonly cwd: string | null;
  readonly threadId?: string | null;
  readonly isDraft?: boolean;
  readonly query: string | null;
}) {
  const hostId = target.environmentId;
  const query = target.query?.trim() ?? null;
  const otherFolders = useSearchFolders({
    environmentId: hostId,
    threadId: target.threadId ?? null,
    isDraft: target.isDraft === true,
  });
  const roots = searchRoots(target.cwd, otherFolders);
  const debouncedQuery = useDebouncedValue(query, SEARCH_DEBOUNCE_MS);
  const mayRead = useListened(
    solus.connections.changes,
    () => hostId !== null && solus.connections.may(hostId, "host.files.read"),
  );
  const isSearchable = mayRead && hostId !== null && roots !== null;
  const checkout = isSearchable ? JSON.stringify([hostId, roots]) : null;
  const key =
    isSearchable && debouncedQuery !== null
      ? solus.files.search.key(hostId, {
          roots,
          query: searchText(debouncedQuery),
          limit: SEARCH_LIMIT,
        })
      : null;
  const read = useHostQuery(solus.files.search, key);
  const [settled, setSettled] = useState<{
    readonly checkout: string;
    readonly matches: readonly FileMatch[];
  } | null>(null);
  if (checkout !== null && read.data !== null && settled?.matches !== read.data) {
    setSettled({ checkout, matches: read.data });
  }
  const matches =
    key === null
      ? NO_MATCHES
      : (read.data ??
        (read.isPending && settled?.checkout === checkout ? settled.matches : NO_MATCHES));
  const entries = useMemo(
    () =>
      matches.map(
        (match): ComposerPathMatch => ({
          path: match.display,
          kind: match.isDir ? "directory" : "file",
          ...(match.label && { label: match.label }),
        }),
      ),
    [matches],
  );
  return {
    entries,
    isPending: query !== debouncedQuery || (key !== null && read.isPending),
  };
}
