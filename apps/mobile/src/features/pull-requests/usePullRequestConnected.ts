import { useListened } from "@solus-mobile/app/app-context";

import { solus } from "../../runtime";

export function usePullRequestConnected(hostId: string) {
  return useListened(
    solus.connections.changes,
    () => solus.connections.state(hostId)?.readiness === "ready",
  );
}
