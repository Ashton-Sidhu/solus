import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import type { PullRequest } from "@solus/contracts/providers";
import { useMessages } from "gt-react-native";
import { useCallback, useMemo, useState } from "react";

import { solus } from "../../runtime";
import { usePullRequestConnected } from "./usePullRequestConnected";
import { usePullRequestRef, type PullRequestParams } from "./pullRequestRef";

const NO_PATHS: ReadonlySet<string> = new Set();

export function usePullRequestFilesViewed(params: PullRequestParams, pr: PullRequest | null) {
  const ref = usePullRequestRef(params);
  const messages = useMessages();
  const supported = pr?.capabilities.viewedFiles === true;
  const viewedKey = solus.pullRequests.viewedKey(ref);
  const query = useHostQuery(solus.pullRequests.viewed, supported ? viewedKey : null);
  const actions = solus.pullRequestActions;
  const marks = useListened(actions.changes, () => actions.viewedMarksOf(ref));
  const writeError = useListened(actions.changes, () => actions.viewedErrorOf(ref));
  const connected = usePullRequestConnected(ref.hostId);
  const permitted = useListened(solus.connections.changes, () =>
    solus.connections.may(ref.hostId, "host.use"),
  );
  const [toggled, setToggled] = useState({ key: viewedKey, paths: NO_PATHS });
  const toggledPaths = toggled.key === viewedKey ? toggled.paths : NO_PATHS;
  const viewedOnHost = useMemo(
    () =>
      new Set(
        query.data?.files.filter((file) => file.state === "viewed").map((file) => file.path) ?? [],
      ),
    [query.data],
  );
  const isViewed = useCallback(
    (path: string) => marks.get(path) ?? viewedOnHost.has(path),
    [marks, viewedOnHost],
  );
  const canToggle = supported && connected && permitted && query.data !== null;
  const toggle = (path: string) => {
    if (!canToggle) return;
    setToggled({ key: viewedKey, paths: new Set(toggledPaths).add(path) });
    actions.markFileViewed(ref, path, !isViewed(path));
  };
  const readError = query.error
    ? (errorDisplayMessage(query.error, messages) ?? query.error.message)
    : null;
  return {
    supported,
    canToggle,
    isViewed,
    toggledHere: (path: string) => toggledPaths.has(path),
    toggle,
    error: writeError ?? readError,
    truncated: query.data ? !query.data.complete : undefined,
  };
}
