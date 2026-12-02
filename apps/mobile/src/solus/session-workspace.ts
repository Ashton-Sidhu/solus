import { useAtomValue } from "@effect/atom-react";
import { resourceAllows } from "@solus/contracts/permissions";
import type { SessionWorkspaceRequest } from "@solus/contracts/session-workspace";
import type { EnvironmentId } from "@t3tools/contracts";
import { hostQueryScope } from "../state/host-query-scope";
import { useEnvironmentQuery } from "../state/query";
import { hostQuery } from "./host-query";
import { solus, solusDirectoryAtom } from "./runtime";

async function workspaceRequest(hostId: string, request: SessionWorkspaceRequest) {
  const scope = hostQueryScope(hostId);
  const connection = solus.connections.connection(hostId);
  if (!connection || !solus.connections.may(hostId, "host.use")) {
    throw new Error("The session host is unavailable.");
  }
  const result = await connection.api.sessionWorkspace(request);
  if (scope !== hostQueryScope(hostId)) throw new Error("The host connection changed.");
  return result;
}

const sessionWorkspace = hostQuery(
  (hostId, input: { sessionId: string; cwd?: string; status?: string }) =>
    workspaceRequest(hostId, { sessionId: input.sessionId }),
  0,
  5_000,
);

export function useSessionWorkspace(hostId: EnvironmentId, input: { sessionId: string; cwd?: string; status?: string } | null) {
  return useEnvironmentQuery(input ? sessionWorkspace({ environmentId: hostId, input }) : null);
}

export function useCanMoveSessionWorkspace(hostId: EnvironmentId | null, sessionId: string | undefined) {
  return useAtomValue(solusDirectoryAtom, (directory) => {
    if (!hostId || !sessionId || !directory.listHosts.connectedEnvironmentIds.has(hostId)) return false;
    const record = solus.threads.thread(hostId, sessionId)?.record;
    return !!record && resourceAllows(record, "edit") &&
      solus.connections.connection(hostId)?.facts.value("capabilities")?.sessionWorkspace === true;
  });
}

export function moveSessionWorkspace(hostId: string, sessionId: string, move: NonNullable<SessionWorkspaceRequest["move"]>) {
  return workspaceRequest(hostId, { sessionId, move });
}
