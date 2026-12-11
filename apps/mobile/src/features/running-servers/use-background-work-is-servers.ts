import { useEffect, useSyncExternalStore } from "react";
import { agentServersOf, backgroundWorkIsServers } from "@solus/client-core/background-work";
import { solus } from "../../runtime";
import { runningServersFor } from "./running-servers-store";

interface PendingWork {
  readonly kind?: string;
  readonly awaited?: boolean;
}

export function useBackgroundWorkIsServers(
  hostId: string,
  sessionId: string,
  tasks: readonly PendingWork[],
): boolean {
  const hidesServers = useSyncExternalStore(
    solus.personal.changes.subscribe,
    () => solus.personal.current().hideServerBackgroundWork,
  );
  const isAwaited = tasks.some((task) => task.awaited);
  const isAsking = hidesServers && !isAwaited && tasks.length > 0 && tasks.every((task) => task.kind === "command");
  const store = runningServersFor(hostId);
  useSyncExternalStore(store.subscribe, () => store.revision);
  useEffect(() => {
    if (isAsking) return store.retainCheckouts([]);
  }, [isAsking, store]);
  const serverCount = isAsking ? agentServersOf(store.servers, sessionId).length : 0;
  return isAsking && backgroundWorkIsServers(isAwaited, tasks, serverCount);
}
