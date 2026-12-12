import type { HostApi } from "@solus/client-core/host-api";
import { sameItems } from "@solus/client-core/keep-equal";
import { isSessionLinkReason } from "@solus/contracts/session-search";
import { isRepositoryKey } from "@solus/contracts/repository-key";
import { plainSnippet } from "@solus/contracts/search-snippet";
import type { SessionRecord, SessionRecordSearchQuery } from "@solus/contracts/types";
import { isSolusApiId } from "@solus/contracts/uplink";
import { historySearchMessageId } from "@solus-mobile/features/conversation/lib/history-search-target";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { THREAD_SEARCH_QUERY_MAX_LENGTH } from "@solus-mobile/lib/client/contracts/threadSearch";
import { THREAD_SEARCH_SETTLE_MS } from "@solus-mobile/lib/client/state/threadSearch";
import { HostQuery, shownValue, type LoadState } from "@solus-mobile/lib/host-query";
import { foldSearchQuery, messageSearchTokens } from "@solus-mobile/lib/shared/paletteSearch";
import { useCallback, useEffect, useRef, useState, useSyncExternalStore } from "react";

import { solus } from "../../runtime";
import { useDebouncedValue } from "../files/useDebouncedValue";

export interface SessionSearchInput {
  readonly query: string;
  readonly folders?: ReadonlyArray<string>;
  readonly namesOnly?: boolean;
  readonly limit?: number;
}

interface SessionMatchDetails {
  readonly key: string;
  readonly hostId: string;
  readonly sessionId: string;
  readonly folderPath: string;
  readonly snippet: string;
  readonly messageCreatedAt: string | null;
}

export type SessionSearchMatch = SessionMatchDetails & (
  | { readonly source: "user" | "assistant"; readonly messageId: string }
  | { readonly source: "issue" | "linkedPullRequest"; readonly messageId: null }
);

export async function searchSessions(
  hostId: string,
  api: Pick<HostApi, "sessionRecordSearch">,
  input: SessionSearchInput,
  remember?: (records: readonly SessionRecord[]) => void,
): Promise<SessionSearchMatch[]> {
  const limit = input.limit ?? 50;
  const scopes: Pick<SessionRecordSearchQuery, "projectRoot" | "repositoryKey">[] =
    input.folders === undefined
      ? [{}]
      : isSolusApiId(hostId)
        ? input.folders.filter(isRepositoryKey).map((repositoryKey) => ({ repositoryKey }))
        : input.folders.map((projectRoot) => ({ projectRoot }));
  const answers = await Promise.all(
    scopes.map((scope) =>
      api.sessionRecordSearch({
        ...scope,
        query: input.query,
        limit,
        ...(input.namesOnly && { namesOnly: true }),
      }),
    ),
  );
  const results = answers
    .flatMap((answer) => answer.results)
    .filter(({ record }) => !record.parentSessionId && !record.delegation && record.view?.archivedAt == null)
    .sort((left, right) => left.rank - right.rank);
  remember?.(results.map(({ record }) => record));
  return results
    .flatMap<SessionSearchMatch>(({ target, snippet, record, ts, reason }) => {
      const details = {
        key: threadKey(hostId, record.sessionId),
        hostId,
        sessionId: record.sessionId,
        folderPath: record.projectRoot || record.projectPath || "~",
        messageCreatedAt: ts > 0 ? new Date(ts).toISOString() : null,
      };
      if (isSessionLinkReason(reason)) {
        return [{ ...details, source: reason.field, snippet: reason.text, messageId: null }];
      }
      if (!target || (target.role !== "user" && target.role !== "assistant")) return [];
      return [{
        ...details,
        source: target.role,
        snippet: plainSnippet(snippet).slice(0, 240),
        messageId: historySearchMessageId(target),
      }];
    })
    .slice(0, limit);
}

export const sessionSearch: HostQuery<SessionSearchInput, SessionSearchMatch[]> = new HostQuery({
  connectionFor: (hostId) => solus.connections.connection(hostId),
  connectionChanges: solus.connections.changes,
  scope: () => solus.sessionCache.scope(),
  idleMs: 0,
  read: (connection, input) => {
    const scope = solus.sessionCache.scope();
    return searchSessions(connection.hostId, connection.api, input, (records) => {
      if (scope !== solus.sessionCache.scope()) return;
      const hostLabel = solus.connections.nameOf(connection.hostId) ?? connection.hostId;
      solus.threads.remember(records.map((record) => ({
        key: threadKey(connection.hostId, record.sessionId),
        hostId: connection.hostId,
        hostLabel,
        record,
      })));
    });
  },
});
solus.registry.onHostRemoved((hostId) => sessionSearch.forgetHost(hostId));
solus.account.changes.subscribe(() => sessionSearch.forgetScope());

interface SearchResults {
  readonly matches: ReadonlyArray<SessionSearchMatch>;
  readonly isLoading: boolean;
  readonly hasFailed: boolean;
}

interface ShownSearch {
  readonly hostIds: ReadonlyArray<string>;
  readonly query: string;
  readonly matches: ReadonlyArray<SessionSearchMatch>;
}

const NO_MATCHES: ReadonlyArray<SessionSearchMatch> = [];
const NO_RESULTS: SearchResults = { matches: NO_MATCHES, isLoading: false, hasFailed: false };

function useSearchResults(hostIds: ReadonlyArray<string>, query: string | null): SearchResults {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (query === null) return () => {};
      const stops = hostIds.map((hostId) =>
        sessionSearch.subscribe(sessionSearch.key(hostId, { query }), listener),
      );
      return () => {
        for (const stop of stops) stop();
      };
    },
    [hostIds, query],
  );
  const held = useRef<{
    readonly hostIds: ReadonlyArray<string>;
    readonly query: string;
    readonly states: ReadonlyArray<LoadState<SessionSearchMatch[]>>;
    readonly results: SearchResults;
  } | null>(null);
  const read = () => {
    if (query === null) return NO_RESULTS;
    const states = hostIds.map((hostId) =>
      sessionSearch.stateOf(sessionSearch.key(hostId, { query })),
    );
    const prior = held.current;
    if (prior && prior.hostIds === hostIds && prior.query === query && sameItems(states, prior.states)) {
      return prior.results;
    }
    const results: SearchResults = {
      matches: states.flatMap((state) => shownValue(state) ?? []),
      isLoading: states.some((state) => state.kind === "idle" || state.kind === "loading"),
      hasFailed: states.length > 0 && states.every((state) => state.kind === "failed"),
    };
    held.current = { hostIds, query, states, results };
    return results;
  };
  return useSyncExternalStore(subscribe, read, read);
}

export function continuesSearchQuery(query: string, shownQuery: string): boolean {
  const current = foldSearchQuery(query);
  const before = foldSearchQuery(shownQuery);
  return (
    current.length > 0 &&
    before.length > 0 &&
    (current.startsWith(before) || before.startsWith(current))
  );
}

export interface SessionSearchAnswer {
  readonly matches: ReadonlyArray<SessionSearchMatch>;
  readonly query: string;
  readonly isPending: boolean;
  readonly isSettled: boolean;
  readonly hasFailed: boolean;
}

export function useSessionSearch(
  hostIds: ReadonlyArray<string>,
  query: string,
): SessionSearchAnswer {
  const normalizedQuery = query.trim().slice(0, THREAD_SEARCH_QUERY_MAX_LENGTH).trim();
  const debouncedQuery = useDebouncedValue(normalizedQuery, hostIds.length > 1 ? 180 : 120);
  const canSearch = hostIds.length > 0 && (messageSearchTokens(normalizedQuery).long.length > 0 || /^#?[1-9]\d*$/.test(normalizedQuery));
  const settledQuery = canSearch && normalizedQuery === debouncedQuery ? debouncedQuery : null;
  const results = useSearchResults(hostIds, settledQuery);
  const ready =
    settledQuery !== null && (!results.isLoading || results.matches.length > 0)
      ? results.matches
      : null;
  const [previous, setPrevious] = useState<ShownSearch | null>(null);
  if (
    ready !== null &&
    settledQuery !== null &&
    (previous?.matches !== ready || previous.hostIds !== hostIds)
  ) {
    setPrevious({ hostIds, query: settledQuery, matches: ready });
  }
  const shown =
    !canSearch
      ? null
      : ready !== null && settledQuery !== null
        ? { query: settledQuery, matches: ready }
        : previous !== null &&
            previous.hostIds === hostIds &&
            continuesSearchQuery(normalizedQuery, previous.query) && !previous.matches.some((match) => match.messageId === null)
          ? previous
          : null;
  const shownQuery = shown?.query ?? null;
  const [settled, setSettled] = useState<Pick<ShownSearch, "hostIds" | "query"> | null>(null);
  const isSettled =
    settled !== null && settled.query === shownQuery && settled.hostIds === hostIds;
  if (settled !== null && !isSettled) setSettled(null);
  const settleDelayMs =
    shownQuery === null || settledQuery !== shownQuery || isSettled
      ? null
      : results.isLoading
        ? THREAD_SEARCH_SETTLE_MS
        : 0;
  useEffect(() => {
    if (settleDelayMs === null || shownQuery === null) return;
    const timer = setTimeout(() => setSettled({ hostIds, query: shownQuery }), settleDelayMs);
    return () => clearTimeout(timer);
  }, [hostIds, settleDelayMs, shownQuery]);
  return {
    matches: shown?.matches ?? NO_MATCHES,
    query: shown?.query ?? "",
    isPending: canSearch && (normalizedQuery !== debouncedQuery || results.isLoading),
    isSettled,
    hasFailed: settledQuery !== null && !results.isLoading && results.hasFailed,
  };
}
