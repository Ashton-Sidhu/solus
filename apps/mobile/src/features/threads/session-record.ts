import type { SessionRecord } from "@solus/contracts/types";
import { usesWindowFilter, visibleInWindow } from "@solus/client-core/organization-filter";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { hostReadScope } from "./session-screen-answers";
import { solus } from "../../runtime";

export async function rememberSession(hostId: string, sessionId: string, confirmed?: SessionRecord) {
  const known = solus.threads.thread(hostId, sessionId);
  if (
    known &&
    visibleInWindow(
      known.record.organizationId,
      solus.account.organizationId,
      usesWindowFilter(hostId, solus.threads.cloudHostIds()),
    )
  ) {
    solus.threads.remember([known]);
    return known.record;
  }
  const scope = hostReadScope(hostId);
  const host = solus.connections.connection(hostId);
  const record = confirmed ?? await host?.api.sessionRecordGet(sessionId);
  if (scope !== hostReadScope(hostId)) throw new Error("The connection changed.");
  if (
    !record ||
    record.sessionId !== sessionId ||
    !visibleInWindow(
      record.organizationId,
      solus.account.organizationId,
      usesWindowFilter(hostId, solus.threads.cloudHostIds()),
    )
  )
    throw new Error("This session is unavailable on this host.");
  solus.threads.remember([{
    hostId,
    hostLabel: solus.connections.nameOf(hostId) ?? hostId,
    key: threadKey(hostId, sessionId),
    record,
  }]);
  return record;
}
