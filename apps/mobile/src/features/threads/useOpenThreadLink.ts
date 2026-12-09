import { resolveLinkedThreadOpen } from "@t3tools/client-runtime/linked-thread";
import { EnvironmentId, type ScopedThreadRef } from "@t3tools/contracts";

import { solus } from "../../solus/runtime";
import { useOpenLinkedThread, useOpenLinkedThreadRead } from "./useOpenLinkedThread";

export function useOpenThreadLink(viaEnvironmentId: EnvironmentId | null) {
  const openThread = useOpenLinkedThread();
  const openLinkedRead = useOpenLinkedThreadRead();
  return (thread: ScopedThreadRef, title: string | null = null) => {
    const sources = solus.connections.pairingHolders();
    const ordered = [
      ...sources.filter(({ info }) => info.hostId === viaEnvironmentId),
      ...sources.filter(({ info }) => info.hostId !== viaEnvironmentId),
    ];
    const linkSource = ordered.find(({ snapshot }) =>
      snapshot?.hosts.some(({ listing }) => listing.hostId === thread.environmentId));
    const linked = linkSource?.snapshot?.hosts.find(({ listing }) => listing.hostId === thread.environmentId);
    const sourceId = linkSource ? EnvironmentId.make(linkSource.info.hostId) : viaEnvironmentId;
    const cloud = solus.cloudSessions.recordFor(thread.threadId);
    const connected = solus.connections.state(thread.environmentId)?.readiness === "ready";
    if (
      sourceId !== null &&
      (linked !== undefined || cloud !== undefined && cloud !== null) &&
      resolveLinkedThreadOpen({
        environmentId: thread.environmentId,
        viaEnvironmentId: sourceId,
        own: { connected },
        linked: true,
      }) === "linked"
    ) {
      const label = linked?.listing.label ?? solus.connections.nameOf(thread.environmentId) ?? thread.environmentId;
      openLinkedRead(thread, { viaEnvironmentId: sourceId, label }, title);
      return;
    }
    openThread({
      environmentId: String(thread.environmentId),
      threadId: String(thread.threadId),
    });
  };
}
