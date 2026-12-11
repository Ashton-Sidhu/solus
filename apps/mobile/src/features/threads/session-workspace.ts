import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import type { SessionWorkspaceInput, SessionWorkspaceMove } from "@solus-mobile/features/git/checkout-git";
import { resourceAllows } from "@solus/contracts/permissions";
import { useCallback, useSyncExternalStore } from "react";
import { solus } from "../../runtime";

export function useSessionWorkspace(hostId: string, input: SessionWorkspaceInput | null) {
  return useHostQuery(solus.git.workspaces, input ? solus.git.workspaces.key(hostId, input) : null);
}

export function useCanMoveSessionWorkspace(hostId: string | null, sessionId: string | undefined) {
  const subscribe = useCallback(
    (listener: () => void) => {
      if (!hostId || !sessionId) return () => {};
      const stops = [
        solus.connections.changes.subscribe(listener),
        solus.sessionList.rowChanges.subscribe(threadKey(hostId, sessionId), listener),
      ];
      return () => stops.forEach((stop) => stop());
    },
    [hostId, sessionId],
  );
  const read = () => {
    if (!hostId || !sessionId || solus.connections.readiness(hostId).readiness !== "ready") return false;
    const record = solus.threads.thread(hostId, sessionId)?.record;
    return !!record && resourceAllows(record, "edit") &&
      solus.connections.existing(hostId)?.facts.value("capabilities")?.sessionWorkspace === true;
  };
  return useSyncExternalStore(subscribe, read, read);
}

export function moveSessionWorkspace(hostId: string, sessionId: string, move: SessionWorkspaceMove) {
  return solus.git.moveWorkspace(hostId, sessionId, move);
}
