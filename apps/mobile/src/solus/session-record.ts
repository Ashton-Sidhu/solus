import type { SessionRecord } from "@solus/contracts/types";
import { hostQuery } from "./host-query";
import { usesWindowFilter, visibleInWindow } from "@solus/client-core/organization-filter";
import { threadKey } from "@solus-mobile/features/threads/thread-directory";
import { hostQueryScope } from "../state/host-query-scope";
import { solus } from "./runtime";

export async function rememberSession(hostId: string, sessionId: string, confirmed?: SessionRecord) {
  const known = solus.threads.thread(hostId, sessionId);
  if (
    known &&
    visibleInWindow(
      known.record.organizationId,
      solus.account.organizationId,
      usesWindowFilter(hostId, solus.threads.cloudHostIds()),
    )
  )
    return known.record;
  const scope = hostQueryScope(hostId);
  const host = solus.connections.connection(hostId);
  const record = confirmed ?? await host?.api.sessionRecordGet(sessionId);
  if (scope !== hostQueryScope(hostId)) throw new Error("The connection changed.");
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
  solus.threads.rememberSearchResult({
    hostId,
    hostLabel: solus.registry.host(hostId)?.label ?? hostId,
    key: threadKey(hostId, sessionId),
    record,
  });
  return record;
}


export const linkedSessionRecord = hostQuery(rememberSession, 30_000, 0);
