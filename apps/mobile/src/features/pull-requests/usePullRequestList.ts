import { useHostQueryStates } from "@solus-mobile/app/use-host-query";
import {
  continuablePullRequestFolders,
  filterPullRequestRows,
  pullRequestListFolders,
  pullRequestListNotices,
  type PullRequestListControls,
} from "@solus-mobile/features/prs/lib/pull-request-list";
import { isGithubAuthError } from "@solus-mobile/features/prs/lib/pr-presentation";
import type { PullRequestFolder, PullRequestListFilter } from "@solus-mobile/features/prs/pull-request-directory";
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
  readonly foldersByHost: ReadonlyMap<string, readonly PullRequestFolder[]> | null;
  readonly connectedHostIds: ReadonlySet<string>;
}) {
  const { hostIds, filter, controls, foldersByHost, connectedHostIds } = input;
  const [selection] = useState(() => new PullRequestListSelection());
  const keys = useMemo(
    () => hostIds.map((hostId) =>
      solus.pullRequests.listKey(hostId, foldersByHost ? { ...filter, folders: foldersByHost.get(hostId) ?? [] } : filter),
    ),
    [hostIds, filter, foldersByHost],
  );
  const states = useHostQueryStates(solus.pullRequests.lists, keys);
  const listings = useMemo(
    () => hostIds.map((hostId, index) => ({ hostId, listing: states[index] ? shownValue(states[index]) : null })),
    [hostIds, states],
  );
  const rows = selection.rows(listings);
  const readableHosts = useMemo(
    () => new Set(hostIds.filter((id, index) => connectedHostIds.has(id) && states[index]?.kind !== "failed")),
    [hostIds, connectedHostIds, states],
  );
  const shownRows = useMemo(
    () =>
      filterPullRequestRows(
        rows,
        controls,
        (hostId) => listings.find((entry) => entry.hostId === hostId)?.listing?.viewerLogin ?? null,
        readableHosts,
      ),
    [rows, controls, listings, readableHosts],
  );
  const folders = useMemo(() => pullRequestListFolders(listings), [listings]);
  const notices = useMemo(() => pullRequestListNotices(listings), [listings]);
  const failures = hostIds.flatMap((hostId, index) => {
    const state = states[index];
    return state?.kind === "failed" ? [{ hostId, error: state.error, shown: state.value !== null }] : [];
  });
  const hasPage = listings.some(({ listing }) =>
    listing?.projects.some(
      (project) =>
        project.kind === "page" &&
        (!controls.projectPath || controls.projectPath === project.projectPath),
    ),
  );
  const listFailure = hasPage ? undefined : failures.find((failure) => !failure.shown);
  const [loadingMore, setLoadingMore] = useState(false);
  const [moreError, setMoreError] = useState<{ readonly keys: string; readonly error: Error } | null>(null);
  const keysJoined = keys.join("\n");
  const loadMoreError = moreError?.keys === keysJoined ? moreError.error : null;
  const continuable = listings.flatMap(({ listing }, index) => {
    const paths = continuablePullRequestFolders(listing);
    return paths.length ? [{ key: keys[index]!, paths }] : [];
  });
  const loadMore = async (isRetry = false) => {
    if (loadingMore || (loadMoreError && !isRetry) || continuable.length === 0) return;
    setLoadingMore(true);
    setMoreError(null);
    await Promise.all(
      continuable.map(async ({ key, paths }) => {
        for (const path of paths) {
          await solus.pullRequests.loadMore(key, path);
          if (solus.pullRequests.lists.stateOf(key).kind === "failed") break;
        }
      }),
    );
    const failed = continuable.map(({ key }) => solus.pullRequests.lists.stateOf(key)).find((state) => state.kind === "failed");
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
    failures: failures.filter((failure) =>
      failure !== listFailure && failure.error !== loadMoreError && !isGithubAuthError(failure.error.message),
    ),
    listFailure,
    hasPage,
    isPending: rows.length === 0 && states.some((state, index) =>
      connectedHostIds.has(hostIds[index]!) && (state.kind === "loading" || state.kind === "idle"),
    ),
    hasMore: continuable.length > 0,
    loadingMore,
    loadMoreError,
    loadMore,
    isRefreshing,
    refresh,
  };
}
