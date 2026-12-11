import { useHostQuery } from "@solus-mobile/app/use-host-query";
import type { PullRequestRef } from "@solus-mobile/features/prs/pull-request-directory";
import { useEffect } from "react";

import { solus } from "../../runtime";

export function usePullRequestDetail(ref: PullRequestRef | null) {
  return useHostQuery(solus.pullRequests.details, ref ? solus.pullRequests.detailKey(ref) : null);
}

export function usePullRequestInterest(ref: PullRequestRef | null) {
  const hostId = ref?.hostId;
  const projectPath = ref?.projectPath;
  const number = ref?.number;
  useEffect(() => {
    if (hostId === undefined || projectPath === undefined || number === undefined) return;
    return solus.pullRequests.want(hostId, projectPath, [{ kind: "review", number }]);
  }, [hostId, projectPath, number]);
}
