import { useListened } from "@solus-mobile/app/app-context";
import { pullRequestPermissions } from "@solus-mobile/features/prs/lib/pull-request-permissions";
import type { PullRequest } from "@solus/contracts/providers";
import { solus } from "../../runtime";
import { usePullRequestConnected } from "./usePullRequestConnected";

export function usePullRequestAccess(hostId: string, pr: PullRequest | null) {
  const connected = usePullRequestConnected(hostId);
  const canWrite = useListened(solus.connections.changes, () =>
    solus.connections.may(hostId, "host.git.write"),
  );
  return { connected, canWrite, permissions: pullRequestPermissions(pr, null, connected) };
}
