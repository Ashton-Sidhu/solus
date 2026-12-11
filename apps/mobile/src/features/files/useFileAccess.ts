import { useListened } from "@solus-mobile/app/app-context";
import { isWaitingForHost } from "@solus/client-core/host-readiness";

import { solus } from "../../runtime";

export function useFileAccess(hostId: string | null) {
  const readiness = useListened(solus.connections.changes, () =>
    hostId ? solus.connections.readiness(hostId).readiness : null,
  );
  const mayRead = useListened(
    solus.connections.changes,
    () => !!hostId && solus.connections.may(hostId, "host.files.read"),
  );
  const isHostReady = readiness === "ready";
  return {
    isHostReady,
    canReadFiles: isHostReady && mayRead,
    isPending: readiness !== null && isWaitingForHost(readiness),
  };
}
