import { useListened } from "@solus-mobile/app/app-context";
import { resourceAllows } from "@solus/contracts/permissions";
import { solus } from "../../runtime";

export function useCanShareWithGuest(hostId: string | null, sessionId: string | undefined): boolean {
  const connected = useListened(
    solus.connections.changes,
    () => hostId !== null && solus.connections.state(hostId)?.readiness === "ready",
  );
  const mayShare = useListened(
    solus.threads.changes,
    () =>
      hostId !== null &&
      !!sessionId &&
      resourceAllows({ role: solus.threads.thread(hostId, sessionId)?.record.role }, "share"),
  );
  return connected && mayShare;
}
