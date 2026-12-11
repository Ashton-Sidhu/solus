import { resourceAllows } from "@solus/contracts/permissions";
import { hostReadScope } from "./session-screen-answers";
import { solus } from "../../runtime";
import { rememberSession } from "./session-record";

export async function forkSessionResponse(input: {
  readonly hostId: string;
  readonly sessionId: string;
  readonly sourceSessionId: string;
  readonly targetSessionId: string;
  readonly pointId: string;
}): Promise<void> {
  const { hostId, sessionId, sourceSessionId, targetSessionId, pointId } = input;
  const connection = solus.connections.connection(hostId);
  if (connection?.state.readiness !== "ready") throw new Error("Reconnect to this host.");
  const scope = hostReadScope(hostId);
  const fork = await connection.api.forkSessionFromResponse({
    sessionId,
    sourceThreadId: sourceSessionId,
    targetSessionId,
    pointId,
  });
  if (scope !== hostReadScope(hostId)) throw new Error("The connection changed.");
  await rememberSession(hostId, targetSessionId, fork);
  if (scope !== hostReadScope(hostId)) throw new Error("The connection changed.");
}

export function canForkSessionResponse(hostId: string, sessionId: string): boolean {
  if (!solus.connections.existing(hostId) || !solus.connections.may(hostId, "host.sessions.start")) return false;
  const record = solus.threads.thread(hostId, sessionId)?.record;
  return !!record && resourceAllows(record, "drive.prompt");
}
