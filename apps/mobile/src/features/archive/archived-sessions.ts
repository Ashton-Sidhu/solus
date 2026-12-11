import { keepEqual, sameItems } from "@solus/client-core/keep-equal";
import { usesWindowFilter, visibleInWindow } from "@solus/client-core/organization-filter";
import type { SessionRecord } from "@solus/contracts/types";
import { HostQuery, shownValue, type LoadState } from "@solus-mobile/lib/host-query";
import { useCallback, useRef, useSyncExternalStore } from "react";

import { solus } from "../../runtime";
import type { ArchivedHostRecords } from "./archivedThreadList";

export const archivedSessions: HostQuery<null, SessionRecord[]> = new HostQuery({
  connectionFor: (hostId) => solus.connections.connection(hostId),
  connectionChanges: solus.connections.changes,
  scope: () => solus.sessionCache.scope(),
  staleTimeMs: 0,
  read: async (connection) => {
    const organizationId = solus.account.organizationId;
    const { records } = await connection.api.sessionRecordList({
      scope: "all",
      includeWorktrees: true,
    });
    const usesFilter = usesWindowFilter(connection.hostId, solus.threads.cloudHostIds());
    return records.filter(
      (record) =>
        record.view?.archivedAt != null &&
        visibleInWindow(record.organizationId, organizationId, usesFilter),
    );
  },
  follow: (connection, changed) =>
    connection.events.subscribe("session.viewChanged", ({ sessionId, view }) => {
      const key = archivedSessions.key(connection.hostId, null);
      let isHeld = false;
      archivedSessions.patch(key, (records) => {
        if (!records.some((record) => record.sessionId === sessionId)) return records;
        isHeld = true;
        return view.archivedAt === null
          ? records.filter((record) => record.sessionId !== sessionId)
          : records.map((record) => (record.sessionId === sessionId ? { ...record, view } : record));
      });
      if (archivedSessions.stateOf(key).kind === "loading" || (!isHeld && view.archivedAt !== null)) {
        changed();
      }
    }),
});
solus.registry.onHostRemoved((hostId) => archivedSessions.forgetHost(hostId));
solus.account.changes.subscribe(() => archivedSessions.forgetScope());

export function forgetArchivedSession(hostId: string, sessionId: string): void {
  archivedSessions.patch(archivedSessions.key(hostId, null), (records) =>
    records.filter((record) => record.sessionId !== sessionId),
  );
}

export interface ArchiveHost {
  readonly hostId: string;
  readonly label: string;
  readonly isConnected: boolean;
}

function subscribeHosts(listener: () => void): () => void {
  const stopRegistry = solus.registry.changes.subscribe(listener);
  const stopConnections = solus.connections.changes.subscribe(listener);
  return () => {
    stopRegistry();
    stopConnections();
  };
}

let shownHosts: ReadonlyArray<ArchiveHost> = [];

function readHosts(): ReadonlyArray<ArchiveHost> {
  const hosts = solus.registry
    .hosts()
    .map((host) => ({
      hostId: host.id,
      label: solus.connections.nameOf(host.id) ?? host.label,
      isConnected: solus.connections.state(host.id)?.readiness === "ready",
    }))
    .sort((left, right) => {
      const leftLabel = left.label.toLocaleLowerCase();
      const rightLabel = right.label.toLocaleLowerCase();
      return leftLabel < rightLabel ? -1 : leftLabel > rightLabel ? 1 : 0;
    });
  shownHosts = keepEqual(hosts, shownHosts);
  return shownHosts;
}

export function useArchiveHosts(): ReadonlyArray<ArchiveHost> {
  return useSyncExternalStore(subscribeHosts, readHosts, readHosts);
}

export interface ArchivedSessionsAnswer {
  readonly hosts: ReadonlyArray<ArchivedHostRecords>;
  readonly hasFailed: boolean;
  readonly isLoading: boolean;
}

export function useArchivedSessions(hostIds: ReadonlyArray<string>): ArchivedSessionsAnswer {
  const subscribe = useCallback(
    (listener: () => void) => {
      const stops = hostIds.map((hostId) =>
        archivedSessions.subscribe(archivedSessions.key(hostId, null), listener),
      );
      return () => {
        for (const stop of stops) stop();
      };
    },
    [hostIds],
  );
  const held = useRef<{
    readonly hostIds: ReadonlyArray<string>;
    readonly states: ReadonlyArray<LoadState<SessionRecord[]>>;
    readonly answer: ArchivedSessionsAnswer;
  } | null>(null);
  const read = () => {
    const states = hostIds.map((hostId) => archivedSessions.stateOf(archivedSessions.key(hostId, null)));
    const prior = held.current;
    if (prior && prior.hostIds === hostIds && sameItems(states, prior.states)) return prior.answer;
    const answer: ArchivedSessionsAnswer = {
      hosts: hostIds.flatMap((hostId, index) => {
        const records = shownValue(states[index]!);
        return records === null ? [] : [{ hostId, records }];
      }),
      hasFailed: states.some((state) => state.kind === "failed"),
      isLoading: states.some((state) => state.kind === "idle" || state.kind === "loading"),
    };
    held.current = { hostIds, states, answer };
    return answer;
  };
  return useSyncExternalStore(subscribe, read, read);
}

export function refreshArchivedSessions(hostIds: ReadonlyArray<string>): void {
  for (const hostId of hostIds) void archivedSessions.refresh(archivedSessions.key(hostId, null));
}
