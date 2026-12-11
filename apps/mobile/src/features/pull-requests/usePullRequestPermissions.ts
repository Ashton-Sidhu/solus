import { useListened } from "@solus-mobile/app/app-context";
import {
  pullRequestPermissions,
  type PullRequestPermissions,
} from "@solus-mobile/features/prs/lib/pull-request-permissions";
import type { PullRequestDetail } from "@solus-mobile/features/prs/pull-request-directory";
import { useMemo } from "react";

import { solus } from "../../runtime";
import { usePullRequestConnected } from "./usePullRequestConnected";

export type PullRequestScreenPermissions = PullRequestPermissions & { readonly readOnly: boolean };

function viewerLoginOf(hostId: string): string | null {
  for (const { value } of solus.pullRequests.lists.shownOf(hostId)) {
    if (value.viewerLogin) return value.viewerLogin;
  }
  return null;
}

export function usePullRequestPermissions(
  params: { readonly environmentId: string },
  detail: PullRequestDetail | null,
): PullRequestScreenPermissions {
  const hostId = params.environmentId;
  const connected = usePullRequestConnected(hostId);
  const mayWrite = useListened(solus.connections.changes, () =>
    solus.connections.may(hostId, "host.git.write"),
  );
  const viewerLogin = useListened(solus.pullRequests.lists.changes, () => viewerLoginOf(hostId));
  const pr = detail?.overview.pullRequest ?? null;
  return useMemo(
    () => ({
      ...pullRequestPermissions(pr, viewerLogin, connected && mayWrite),
      readOnly: connected && !mayWrite,
    }),
    [pr, viewerLogin, connected, mayWrite],
  );
}
