import { useHostQueryStates } from "@solus-mobile/app/use-host-query";
import {
  continuablePullRequestFolders,
  filterPullRequestRows,
  pullRequestListFolders,
  pullRequestListNotices,
  rowsInFolders,
  type PullRequestListControls,
} from "@solus-mobile/features/prs/lib/pull-request-list";
import type { PullRequestListFilter } from "@solus-mobile/features/prs/pull-request-directory";
import { PullRequestListSelection } from "@solus-mobile/features/prs/pull-request-list-selection";
import { shownValue } from "@solus-mobile/lib/host-query";
import { keepEqual } from "@solus/client-core/keep-equal";
import { useMemo, useState, useSyncExternalStore } from "react";

import { solus } from "../../runtime";

export interface PullRequestHost {
  readonly id: string;
  readonly label: string;
  readonly isReady: boolean;
  readonly mayWrite: boolean;
}

let shownHosts: readonly PullRequestHost[] = [];

function pullRequestHosts() {
  shownHosts = keepEqual(
    solus.registry
      .hosts()
      .map((host) => ({
        id: host.id,
        label: solus.connections.nameOf(host.id) ?? host.label,
        isReady: solus.connections.state(host.id)?.readiness === "ready",
        mayWrite: solus.connections.may(host.id, "host.git.write"),
      }))
      .sort((left, right) => left.id.localeCompare(right.id)),
    shownHosts,
  );
  return shownHosts;
}

function subscribeHosts(listener: () => void) {
  const stops = [
    solus.registry.changes.subscribe(listener),
    solus.connections.changes.subscribe(listener),
  ];
  return () => stops.forEach((stop) => stop());
}

export function usePullRequestHosts() {
  return useSyncExternalStore(subscribeHosts, pullRequestHosts, pullRequestHosts);
}

export function usePullRequestList(input: {
  readonly hostIds: readonly string[];
  readonly filter: PullRequestListFilter;
  readonly controls: PullRequestListControls;
  readonly foldersByHost: ReadonlyMap<string, readonly string[]> | null;
  readonly connectedHostIds: ReadonlySet<string>;
}) {
  const { hostIds, filter, controls, foldersByHost, connectedHostIds } = input;
  const [selection] = useState(() => new PullRequestListSelection(solus.pullRequests));
  const keys = useMemo(
    () => hostIds.map((hostId) => solus.pullRequests.listKey(hostId, filter)),
    [hostIds, filter],
  );
  const states = useHostQueryStates(solus.pullRequests.lists, keys);
  const listings = useMemo(
    () => hostIds.map((hostId, index) => ({ hostId, listing: states[index] ? shownValue(states[index]) : null })),
    [hostIds, states],
  );
  const rows = useMemo(
    () => (states.length ? selection.rows(hostIds, filter) : []),
    [selection, states, hostIds, filter],
  );
  const shownRows = useMemo(
    () =>
      filterPullRequestRows(
        rowsInFolders(rows, foldersByHost),
        controls,
        (hostId) => listings.find((entry) => entry.hostId === hostId)?.listing?.viewerLogin ?? null,
        connectedHostIds,
      ),
    [rows, foldersByHost, controls, listings, connectedHostIds],
  );
  const folders = useMemo(() => pullRequestListFolders(listings), [listings]);
  const notices = useMemo(() => pullRequestListNotices(listings), [listings]);
  const failures = hostIds.flatMap((hostId, index) => {
    const state = states[index];
    return state?.kind === "failed" ? [{ hostId, error: state.error, shown: state.value !== null }] : [];
  });
  const hasPage = listings.some(({ hostId, listing }) =>
    listing?.projects.some(
      (project) =>
        project.kind === "page" &&
        (!controls.projectPath || controls.projectPath === project.projectPath) &&
        (!foldersByHost || foldersByHost.get(hostId)?.includes(project.projectPath)),
    ),
  );
  const listFailure = hasPage ? undefined : failures.find((failure) => !failure.shown);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<{ readonly keys: string; readonly error: Error } | null>(null);
  const keysJoined = keys.join("\n");
  const loadMoreError = moreError?.keys === keysJoined ? moreError.error : null;
  const continuable = listings.flatMap(({ hostId, listing }) => {
    const paths = continuablePullRequestFolders(listing);
    return paths.length ? [{ hostId, paths }] : [];
  });
  const loadMore = async (isRetry = false) => {
    if (loadingMore || (loadMoreError && !isRetry) || continuable.length === 0) return;
    setLoadingMore(true);
    setMoreError(null);
    await Promise.all(
      continuable.map(async ({ hostId, paths }) => {
        for (const path of paths) await solus.pullRequests.loadMore(hostId, filter, path);
      }),
    );
    const failed = keys.map(solus.pullRequests.lists.stateOf).find((state) => state.kind === "failed");
    if (failed?.kind === "failed") setMoreError({ keys: keysJoined, error: failed.error });
    setLoadingMore(false);
  };
  const [isRefreshing, setRefreshing] = useState(false);
  const refresh = async () => {
    if (isRefreshing) return;
    setRefreshing(true);
    setMoreError(null);
    await Promise.all(keys.map((key) => solus.pullRequests.lists.refresh(key)));
    setRefreshing(false);
  };
  return {
    rows,
    shownRows,
    folders,
    notices,
    failures: failures.filter((failure) => failure !== listFailure && failure.error !== loadMoreError),
    listFailure,
    hasPage,
    isPending: rows.length === 0 && states.some((state) => state.kind === "loading" || state.kind === "idle"),
    hasMore: continuable.length > 0,
    loadingMore,
    loadMoreError,
    loadMore,
    isRefreshing,
    refresh,
  };
}
