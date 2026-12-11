import { resolveLinkedThreadOpen } from "@solus-mobile/lib/client/linkedThread";

import { solus } from "../../runtime";
import { useOpenLinkedThread, useOpenLinkedThreadRead } from "./useOpenLinkedThread";

export function useOpenThreadLink(viaHostId: string | null) {
  const openThread = useOpenLinkedThread();
  const openLinkedRead = useOpenLinkedThreadRead();
  return (
    thread: { readonly environmentId: string; readonly threadId: string },
    title: string | null = null,
  ) => {
    const sources = solus.connections.pairingHolders();
    const ordered = [
      ...sources.filter(({ info }) => info.hostId === viaHostId),
      ...sources.filter(({ info }) => info.hostId !== viaHostId),
    ];
    const linkSource = ordered.find(({ snapshot }) =>
      snapshot?.hosts.some(({ listing }) => listing.hostId === thread.environmentId));
    const linked = linkSource?.snapshot?.hosts.find(({ listing }) => listing.hostId === thread.environmentId);
    const sourceId = linkSource ? linkSource.info.hostId : viaHostId;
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
    openThread({ environmentId: thread.environmentId, threadId: thread.threadId });
  };
}
