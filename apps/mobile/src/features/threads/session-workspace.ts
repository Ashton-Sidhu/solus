import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { useHostQuery } from "@solus-mobile/app/use-host-query";
import type { SessionWorkspaceInput, SessionWorkspaceMove } from "@solus-mobile/features/git/checkout-git";
import { resourceAllows } from "@solus/contracts/permissions";
import { useCallback, useEffect, useSyncExternalStore } from "react";
import { solus } from "../../runtime";

export function useSessionWorkspace(hostId: string, input: SessionWorkspaceInput | null) {
  const key = input ? solus.git.workspaces.key(hostId, input) : null;
  const state = useHostQuery(solus.git.workspaces, key);
  const { cwd, sessionId } = input ?? {};
  useEffect(() => {
    if (!key || !sessionId || !cwd || state.isPending || !state.data || state.data.cwd === cwd) return;
    const current = solus.git.workspaces.stateOf(key);
    if (current.kind === "ready" && current.value === state.data)
      solus.openConversation(hostId, sessionId)?.controller.syncWorkspace(cwd, current.value);
  }, [hostId, sessionId, cwd, key, state.data, state.isPending]);
  return state;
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

export async function moveSessionWorkspace(hostId: string, sessionId: string, move: SessionWorkspaceMove) {
  const result = await solus.git.moveWorkspace(hostId, sessionId, move);
  solus.openConversation(hostId, sessionId)?.controller.syncWorkspace(move.from, result);
  return result;
}
