import {
  legacyThreadPullRequestKey,
  threadPullRequestKeyOf,
} from "@t3tools/client-runtime/thread-pull-requests";
import {
  composerPullRequestsFromLinks,
  filterComposerPullRequestMatches,
  withLinkedComposerPullRequestsFirst,
} from "@t3tools/shared/composerPullRequestMatches";
import { sameHostPath } from "@solus/contracts/host-path";
import { hostThreadSearch } from "../solus/thread-search";
import { searchFiles } from "../solus/checkout-files";
import { useCheckoutAccess } from "../solus/use-checkout-files";
import { useSearchFolders } from "../solus/use-session-controller";
import { mergeBranchRefPages, type VcsRefTarget } from "@t3tools/client-runtime/state/vcs";
import type {
  EnvironmentId,
  OrchestrationV2ProjectedTurnItem,
  ProjectId,
  ThreadPullRequestLink,
  VcsListRefsResult,
  VcsRef,
} from "@t3tools/contracts";
import {
  createThreadSearchResultsAtomFamily,
  makeThreadSearchKey,
  THREAD_SEARCH_SETTLE_MS,
  visibleThreadSearch,
  type EnvironmentThreadSearchMatch,
  type SettledThreadSearch,
  type ThreadSearchResultsState,
  type ThreadSearchScope,
} from "@t3tools/client-runtime/state/thread-search";
import { THREAD_SEARCH_QUERY_MAX_LENGTH, trimAsciiWhitespace } from "@t3tools/contracts";
import { messageSearchTokens } from "@t3tools/shared/paletteSearch";
import { useAtomValue } from "@effect/atom-react";
import * as Cause from "effect/Cause";
import { turnItemDetailRevision } from "@t3tools/client-runtime/work-log/item-detail";
import * as Option from "effect/Option";
import { AsyncResult, Atom } from "effect/reactivity";
import { useCallback, useEffect, useMemo, useState } from "react";

import { appAtomRegistry } from "./atom-registry";
import { orchestrationEnvironment } from "./orchestration";
import { olderSettledThreads, threadFamilies } from "./threads";
import { useEnvironmentQuery } from "./query";
import { msg, useMessages } from "gt-react-native";
import { useVcsQueryScope, vcsEnvironment } from "./vcs";
import { composerPullRequests } from "./pull-requests";
import {
  buildCheckpointDiffTargets,
  normalizeComposerPathSearchQuery,
  type CheckpointDiffTarget,
} from "./queryTargets";

const COMPOSER_PATH_SEARCH_DEBOUNCE_MS = 200;
const COMPOSER_PATH_SEARCH_LIMIT = 20;
const THREAD_SEARCH_DEBOUNCE_MS = 120;
const VCS_REF_LIST_LIMIT = 100;
const EMPTY_REFS: ReadonlyArray<VcsRef> = [];
const INITIAL_BRANCH_CURSORS = [undefined] as const;
const EMPTY_THREAD_SEARCH_MATCHES: ReadonlyArray<EnvironmentThreadSearchMatch> = Object.freeze([]);
const EMPTY_THREAD_SEARCH_ATOM = Atom.make<ThreadSearchResultsState>({
  matches: EMPTY_THREAD_SEARCH_MATCHES,
  isLoading: false,
  failed: false,
  rows: [],
}).pipe(Atom.withLabel("mobile:thread-search:empty"));

const olderSettledBeforeAtom = Atom.family((environmentId: EnvironmentId) =>
  Atom.make((get) => get(olderSettledThreads.olderSettledAtom(environmentId))?.before ?? null).pipe(
    Atom.withLabel(`mobile:older-settled-before:${environmentId}`),
  ),
);
const anyOlderSettledAtom = Atom.family((environmentIdsKey: string) =>
  Atom.make((get) =>
    (JSON.parse(environmentIdsKey) as ReadonlyArray<EnvironmentId>).some(
      (environmentId) => get(olderSettledBeforeAtom(environmentId)) !== null,
    ),
  ).pipe(Atom.withLabel(`mobile:any-older-settled:${environmentIdsKey}`)),
);
const threadSearch = createThreadSearchResultsAtomFamily({
  getSearchAtom: (environmentId, input) =>
    input.olderSettledBefore === undefined
      ? hostThreadSearch(JSON.stringify([environmentId, input]))
      : olderSettledThreads.searchAtom(environmentId, input),
  olderSettledBefore: olderSettledBeforeAtom,
  labelPrefix: "mobile:thread-search",
});

export interface ComposerPathSearchTarget {
  readonly environmentId: EnvironmentId | null;
  readonly cwd: string | null;
  readonly threadId?: string | null;
  readonly isDraft?: boolean;
  readonly query: string | null;
}

export function useDebouncedValue<A>(value: A, delayMs: number): A {
  const [debounced, setDebounced] = useState(value);

  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- timer that publishes the value after the delay and clears on change
  useEffect(() => {
    const timer = setTimeout(() => {
      setDebounced(value);
    }, delayMs);
    return () => {
      clearTimeout(timer);
    };
  }, [delayMs, value]);

  return debounced;
}

export function useComposerPullRequestSearch(input: {
  environmentId: EnvironmentId | null;
  projectId: ProjectId | null;
  repository: string | null;
  threadPullRequests?: ReadonlyArray<ThreadPullRequestLink> | undefined;
  query: string | null;
}) {
  const query = useDebouncedValue(input.query, 180);
  const linked =
    input.projectId === null
      ? []
      : composerPullRequestsFromLinks(input.threadPullRequests ?? [], input.projectId);
  const ready =
    query === input.query &&
    query !== null &&
    input.environmentId !== null &&
    input.projectId !== null &&
    input.repository !== null;
  const numeric = query !== null && /^\d*$/.test(query);
  const list = useEnvironmentQuery(
    ready
      ? composerPullRequests.list({
          environmentId: input.environmentId!,
          input: {
            projectId: input.projectId!,
            state: "all",
            limit: 200,
            ...(!numeric && query ? { query } : {}),
          },
        })
      : null,
  );
  const number = numeric && query ? Number(query) : null;
  const hasExact = list.data?.entries.some(
    (entry) =>
      entry.number === number && entry.repository.toLowerCase() === input.repository?.toLowerCase(),
  );
  const exact = useEnvironmentQuery(
    ready && number !== null && Number.isSafeInteger(number) && number > 0 && !hasExact
      ? composerPullRequests.detail({
          environmentId: input.environmentId!,
          input: { projectId: input.projectId!, repository: input.repository!, number },
        })
      : null,
  );
  const exactEntry = exact.data
    ? { ...exact.data, host: legacyThreadPullRequestKey(exact.data).host }
    : null;
  const entries = (() => {
    if (input.query === null || input.projectId === null || input.repository === null) return [];
    if (/^\d*$/.test(input.query)) {
      return filterComposerPullRequestMatches({
        keyOf: threadPullRequestKeyOf,
        entries: ready ? [...(exactEntry ? [exactEntry] : []), ...(list.data?.entries ?? [])] : [],
        linked,
        projectId: input.projectId,
        repository: input.repository,
        query: input.query,
        limit: 20,
      });
    }
    if (!ready) {
      return withLinkedComposerPullRequestsFirst({
        keyOf: threadPullRequestKeyOf,
        matches: [],
        linked,
        query: input.query,
        limit: 20,
      });
    }
    const words = (query ?? "").toLowerCase().split(/\s+/).filter(Boolean);
    const found = [...(exactEntry ? [exactEntry] : []), ...(list.data?.entries ?? [])].filter(
      (entry) =>
        entry.projectId === input.projectId &&
        entry.repository.toLowerCase() === input.repository?.toLowerCase() &&
        words.every((word) =>
          `${entry.title} ${entry.headBranch} ${entry.baseBranch}`.toLowerCase().includes(word),
        ),
    );
    const unique = new Map<string, (typeof found)[number]>();
    for (const entry of found) {
      const key = threadPullRequestKeyOf(entry);
      if (!unique.has(key)) unique.set(key, entry);
    }
    return withLinkedComposerPullRequestsFirst({
      keyOf: threadPullRequestKeyOf,
      matches: [...unique.values()].sort((left, right) =>
        right.updatedAt.localeCompare(left.updatedAt),
      ),
      linked,
      query: query ?? "",
      limit: 20,
    });
  })();
  return {
    entries,
    isPending: input.query !== null && (query !== input.query || list.isPending || exact.isPending),
    error: list.error ?? list.data?.errors[0]?.message ?? exact.error,
  };
}

export function useThreadSearch(
  environmentIds: ReadonlyArray<EnvironmentId>,
  query: string,
  scope: ThreadSearchScope = {},
): {
  readonly matches: ReadonlyArray<EnvironmentThreadSearchMatch>;
  readonly query: string;
  readonly isPending: boolean;
  readonly isSettled: boolean;
  readonly failed: boolean;
} {
  const normalizedQuery = query.trim().slice(0, THREAD_SEARCH_QUERY_MAX_LENGTH).trim();
  const scopedEnvironmentIds = scope.projectIdsByEnvironment === undefined
    ? environmentIds
    : environmentIds.filter((id) => (scope.projectIdsByEnvironment?.[id]?.length ?? 0) > 0);
  const debouncedQuery = useDebouncedValue(normalizedQuery, scopedEnvironmentIds.length > 1 ? 180 : THREAD_SEARCH_DEBOUNCE_MS);
  const anyOlderSettled = useAtomValue(anyOlderSettledAtom(JSON.stringify(scopedEnvironmentIds)));
  const canSearch =
    scopedEnvironmentIds.length > 0 &&
    ((scope.titlesOnly !== true && messageSearchTokens(normalizedQuery).long.length > 0) ||
      (anyOlderSettled && normalizedQuery.length >= 2));
  const settledQuery = canSearch && normalizedQuery === debouncedQuery ? debouncedQuery : null;
  const searchKeyOf = (searchQuery: string) =>
    makeThreadSearchKey(environmentIds, searchQuery, scope);
  const searchKey = settledQuery === null ? null : searchKeyOf(settledQuery);
  const result = useAtomValue(
    searchKey === null ? EMPTY_THREAD_SEARCH_ATOM : threadSearch.results(searchKey),
  );
  const isPending = canSearch && (normalizedQuery !== debouncedQuery || result.isLoading);
  const failed = settledQuery !== null && !result.isLoading && result.failed;
  const ready =
    settledQuery !== null &&
    (!result.isLoading || result.matches.length > 0 || result.rows.length > 0)
      ? { query: settledQuery, matches: result.matches }
      : null;
  const scopeKey = searchKeyOf("");
  const [previous, setPrevious] = useState<(SettledThreadSearch & { scopeKey: string }) | null>(null);
  if (ready !== null && (previous?.matches !== ready.matches || previous.scopeKey !== scopeKey)) {
    setPrevious({ ...ready, scopeKey });
  }
  const visible = canSearch
    ? visibleThreadSearch(normalizedQuery, ready, previous?.scopeKey === scopeKey ? previous : null)
    : { query: "", matches: EMPTY_THREAD_SEARCH_MATCHES };
  const shownKey = visible.query === "" ? null : searchKeyOf(visible.query);
  const [settledKey, setSettledKey] = useState<string | null>(null);
  if (settledKey !== null && settledKey !== shownKey) setSettledKey(null);
  const settleDelayMs = shownKey === null || searchKey !== shownKey || settledKey === shownKey
    ? null
    : result.isLoading ? THREAD_SEARCH_SETTLE_MS : 0;
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- locks result order after the final response renders or the settle window expires
  useEffect(() => {
    if (settleDelayMs === null || shownKey === null) return;
    const timer = setTimeout(() => setSettledKey(shownKey), settleDelayMs);
    return () => clearTimeout(timer);
  }, [settleDelayMs, shownKey]);
  // oxlint-disable-next-line t3code/no-unreasoned-state-sync -- mounts the shown search results' rows into the shared thread registry until newer results replace them
  useEffect(() => {
    if (shownKey === null) return;
    const environments = (JSON.parse(shownKey) as [ReadonlyArray<EnvironmentId>])[0];
    const releases = environments.map((environmentId) =>
      threadFamilies.mountRows(
        appAtomRegistry,
        environmentId,
        `search:${shownKey}`,
        threadSearch.rows(shownKey, environmentId),
      ),
    );
    return () => {
      for (const release of releases) release();
    };
  }, [shownKey]);
  return {
    matches: visible.matches,
    query: visible.query,
    isPending,
    isSettled: shownKey !== null && shownKey === settledKey,
    failed,
  };
}

export function useBranches(input: {
  readonly environmentId: EnvironmentId | null;
  readonly cwd: string | null;
  readonly query?: string | null;
}) {
  const query = trimAsciiWhitespace(input.query ?? "");
  return useEnvironmentQuery(
    input.environmentId !== null && input.cwd !== null
      ? vcsEnvironment.listRefs({
          environmentId: input.environmentId,
          input: {
            cwd: input.cwd,
            ...(query.length > 0 ? { query } : {}),
            limit: VCS_REF_LIST_LIMIT,
          },
        })
      : null,
  );
}

export function usePaginatedBranches(target: VcsRefTarget) {
  const resolve = useMessages();
  const query = trimAsciiWhitespace(target.query ?? "");
  const scope = useVcsQueryScope(target.environmentId ?? "");
  const sourceKey =
    target.environmentId !== null && target.cwd !== null
      ? JSON.stringify([scope, target.environmentId, target.cwd])
      : null;
  const targetKey = sourceKey === null ? null : JSON.stringify([sourceKey, query]);
  const [pagination, setPagination] = useState<{
    readonly targetKey: string | null;
    readonly cursors: ReadonlyArray<number | undefined>;
  }>({
    targetKey,
    cursors: INITIAL_BRANCH_CURSORS,
  });
  const cursors = pagination.targetKey === targetKey ? pagination.cursors : INITIAL_BRANCH_CURSORS;
  const pageAtoms = useMemo(
    () =>
      target.environmentId !== null && target.cwd !== null
        ? cursors.map((cursor) =>
            vcsEnvironment.listRefs({
              environmentId: target.environmentId!,
              input: {
                cwd: target.cwd!,
                ...(query.length > 0 ? { query } : {}),
                ...(cursor === undefined ? {} : { cursor }),
                limit: VCS_REF_LIST_LIMIT,
              },
            }),
          )
        : [],
    [target.environmentId, target.cwd, query, cursors],
  );
  const pagesAtom = useMemo(
    () =>
      Atom.make((get) => pageAtoms.map((atom) => get(atom))).pipe(
        Atom.withLabel(`mobile:vcs-ref-pages:${targetKey ?? "empty"}`),
      ),
    [pageAtoms, targetKey],
  );
  const results = useAtomValue(pagesAtom);
  const data = useMemo((): VcsListRefsResult | null => {
    const values = results.flatMap((result) => {
      const value = AsyncResult.getOrElse(result, () => null);
      return value === null ? [] : [value];
    });
    const first = values[0] ?? null;
    const last = values.at(-1) ?? null;
    return first === null || last === null
        ? null
        : {
            refs: mergeBranchRefPages(values),
            isRepo: first.isRepo,
            hasPrimaryRemote: first.hasPrimaryRemote,
            nextCursor: last.nextCursor,
            totalCount: Math.max(...values.map((value) => value.totalCount)),
          };
  }, [results]);
  const lastResult = results.at(-1);
  const isFetchingNextPage =
    results.length > 1 &&
    lastResult?.waiting === true &&
    Option.isNone(AsyncResult.value(lastResult));
  const failed = results.find((result) => result._tag === "Failure");
  const isPending = results.some((result) => result.waiting);
  const [settled, setSettled] = useState<{
    readonly sourceKey: string;
    readonly results: typeof results;
    readonly data: VcsListRefsResult;
  } | null>(null);
  if (data !== null && sourceKey !== null && settled?.results !== results) {
    setSettled({ sourceKey, results, data });
  }
  const shownData =
    data === null && isPending && failed === undefined && settled !== null && settled.sourceKey === sourceKey
      ? settled.data
      : data;
  const error =
    failed?._tag === "Failure"
      ? (() => {
          const cause = Cause.squash(failed.cause);
          return cause instanceof Error && cause.message.trim().length > 0
            ? cause.message
            : resolve(msg("Failed to load refs."));
        })()
      : null;
  const refresh = useCallback(() => {
    const firstPage = pageAtoms[0];
    setPagination({ targetKey, cursors: INITIAL_BRANCH_CURSORS });
    if (firstPage !== undefined) appAtomRegistry.refresh(firstPage);
  }, [pageAtoms, targetKey]);
  const nextCursor = data?.nextCursor;
  const loadNext = useCallback(() => {
    if (targetKey === null || nextCursor == null) return;
    setPagination((current) => {
      const currentCursors =
        current.targetKey === targetKey ? current.cursors : INITIAL_BRANCH_CURSORS;
      return currentCursors.includes(nextCursor)
        ? current
        : { targetKey, cursors: [...currentCursors, nextCursor] };
    });
  }, [nextCursor, targetKey]);

  return {
    data: shownData,
    refs: shownData?.refs ?? EMPTY_REFS,
    error,
    isPending,
    isFetchingNextPage,
    refresh,
    loadNext,
  };
}

export function useComposerPathSearch(target: ComposerPathSearchTarget) {
  const resolve = useMessages();
  const query = normalizeComposerPathSearchQuery(target.query);
  const otherFolders = useSearchFolders({
    environmentId: target.environmentId,
    threadId: target.threadId ?? null,
    isDraft: target.isDraft === true,
  });
  const rootList = target.cwd === null ? null : [target.cwd];
  for (const folder of otherFolders ? otherFolders.split("\0") : []) {
    if (rootList && !rootList.some((root) => sameHostPath(root, folder))) rootList.push(folder);
  }
  const roots = rootList?.join("\0") ?? null;
  const normalizedTarget = { environmentId: target.environmentId, roots, query };
  const debouncedTarget = useDebouncedValue(normalizedTarget, COMPOSER_PATH_SEARCH_DEBOUNCE_MS);
  const fileAccess = useCheckoutAccess(debouncedTarget.environmentId);
  const { canReadFiles } = fileAccess;
  const scope = useVcsQueryScope(debouncedTarget.environmentId ?? "");
  const searchRoots = debouncedTarget.roots?.split("\0") ?? null;
  const searchTarget =
    debouncedTarget.environmentId !== null &&
    searchRoots !== null &&
    debouncedTarget.query !== null
      ? {
          environmentId: debouncedTarget.environmentId,
          accountKey: fileAccess.accountKey,
          input: {
            cwd: searchRoots[0]!,
            roots: searchRoots,
            query: debouncedTarget.query.slice(0, 256).replace(/[\uD800-\uDBFF]$/, ""),
            limit: COMPOSER_PATH_SEARCH_LIMIT,
          },
        }
      : null;
  const result = useEnvironmentQuery(
    canReadFiles && searchTarget !== null ? searchFiles(searchTarget) : null,
  );
  const hasTarget = searchTarget !== null;
  const isSameCheckout =
    normalizedTarget.environmentId === debouncedTarget.environmentId &&
    normalizedTarget.roots === debouncedTarget.roots;

  const sourceKey =
    canReadFiles && hasTarget && isSameCheckout
      ? JSON.stringify([scope, debouncedTarget.environmentId, debouncedTarget.roots])
      : null;
  const [settled, setSettled] = useState<{
    readonly sourceKey: string;
    readonly data: NonNullable<typeof result.data>;
  } | null>(null);
  if (settled && settled.sourceKey !== sourceKey) {
    setSettled(null);
  } else if (sourceKey !== null && result.data !== null && settled?.data !== result.data) {
    setSettled({ sourceKey, data: result.data });
  }
  const shownData =
    result.data === null && result.isPending && !result.error && settled?.sourceKey === sourceKey
      ? settled.data
      : result.data;

  return {
    entries: sourceKey !== null ? (shownData?.entries ?? []) : [],
    error:
      !hasTarget || fileAccess.isPending
        ? null
        : canReadFiles
          ? result.error
          : (fileAccess.error ?? resolve(msg("This connection cannot search host files."))),
    isPending:
      !isSameCheckout ||
      normalizedTarget.query !== debouncedTarget.query ||
      (hasTarget && (fileAccess.isPending || result.isPending)),
    refresh: result.refresh,
  };
}

export function useCheckpointDiff(target: CheckpointDiffTarget) {
  const targets = buildCheckpointDiffTargets(target);
  const fullThread = useEnvironmentQuery(
    targets.fullThread === null
      ? null
      : orchestrationEnvironment.fullThreadDiff(targets.fullThread),
  );
  const turn = useEnvironmentQuery(
    targets.turn === null ? null : orchestrationEnvironment.turnDiff(targets.turn),
  );
  return targets.fullThread === null ? turn : fullThread;
}

export function useTurnItemDetail(
  target: {
    readonly environmentId: EnvironmentId;
    readonly row: OrchestrationV2ProjectedTurnItem;
  } | null,
) {
  return useEnvironmentQuery(
    target === null
      ? null
      : orchestrationEnvironment.turnItem({
          environmentId: target.environmentId,
          input: {
            threadId: target.row.sourceThreadId,
            itemId: target.row.sourceItemId,
            revision: turnItemDetailRevision(target.row.item),
          },
        }),
  );
}
