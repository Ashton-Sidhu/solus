import { useListened } from "@solus-mobile/app/app-context";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import { reviewGuideState } from "@solus-mobile/features/prs/lib/pull-request-guide-state";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import type { PullRequest } from "@solus/contracts/providers";
import { useFocusEffect } from "@react-navigation/native";
import { useMessages } from "gt-react-native";
import { useCallback } from "react";

import { solus } from "../../../runtime";
import { usePullRequestConnected } from "../usePullRequestConnected";
import { usePullRequestRef, type PullRequestParams } from "../pullRequestRef";

export function useReviewGuidesEnabled(params: PullRequestParams) {
  return useListened(
    solus.registry.changes,
    () => solus.registry.host(params.environmentId) !== undefined,
  );
}

export function useReviewGuide(params: PullRequestParams, pr: PullRequest | null, visible = true) {
  const guides = solus.pullRequestGuides;
  const ref = usePullRequestRef(params);
  const messages = useMessages();
  const enabled = useReviewGuidesEnabled(params);
  const key = enabled && visible && pr ? guides.guideKey(ref, pr) : null;
  const query = useHostQuery(guides.guides, key);
  const connected = usePullRequestConnected(ref.hostId);
  const permitted = useListened(solus.connections.changes, () =>
    solus.connections.may(ref.hostId, "host.use"),
  );
  const starting = useListened(guides.changes, () => guides.isStarting(ref));
  const startError = useListened(guides.changes, () => guides.startErrorOf(ref));
  const canWrite = connected && permitted;
  const state = pr ? reviewGuideState(query.data, pr) : null;
  const running = starting || state?.running === true;
  useFocusEffect(
    useCallback(() => {
      if (key !== null) void guides.guides.load(key);
    }, [guides, key]),
  );
  const write = () => {
    if (!enabled || !canWrite || running || !pr) return;
    void guides.request(ref, pr);
  };
  const status = query.data?.status ?? null;
  return {
    data: query.data,
    guide: state?.guide ?? null,
    stale: state?.stale === true,
    failure: state?.failure ?? null,
    startedAt: running && status ? status.updatedAt : null,
    error: query.error ? (errorDisplayMessage(query.error, messages) ?? query.error.message) : null,
    refresh: query.refresh,
    enabled,
    canWrite,
    running,
    write,
    startError,
  };
}
