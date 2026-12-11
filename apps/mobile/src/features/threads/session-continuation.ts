import { resourceAllows } from "@solus/contracts/permissions";
import { AGENT_LABELS } from "@solus/contracts/types";
import type { SessionSyncCardNames } from "@solus/client-core/session-sync-card";
import { useListened } from "@solus-mobile/app/app-context";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { continueBlock, type ContinueBlock } from "@solus-mobile/features/conversation/lib/session-continuation";
import { useSessionStore } from "@solus-mobile/features/conversation/use-session-store";
import { useSyncExternalStore } from "react";
import { HostQuery } from "@solus-mobile/lib/host-query";
import { solus } from "../../runtime";

const subscribeNothing = () => () => {};

function continueBlockOf(store: ConversationStore): ContinueBlock | null {
  return continueBlock({
    continuation: store.controller.continuation,
    mayDrive: store.controller.mayDrive,
    hasUnsentPrompts: store.controller.hasUnsentPrompts,
  });
}

function useStoreBlock(store: ConversationStore | null): ContinueBlock | null {
  const read = () => (store ? continueBlockOf(store) : null);
  return useSyncExternalStore(store?.meta.subscribe ?? subscribeNothing, read, read);
}

export function useContinueBlock(hostId: string, sessionId: string, enabled = true): ContinueBlock | null {
  return useStoreBlock(useSessionStore(solus, enabled ? hostId : null, enabled ? sessionId : null));
}

export function useOpenContinueBlock(hostId: string | null, sessionId: string | undefined): ContinueBlock | null {
  const store = useListened(solus.threads.changes, () =>
    hostId !== null && sessionId ? solus.openConversation(hostId, sessionId) : null,
  );
  return useStoreBlock(store);
}

export function useCanContinueOnHost(hostId: string | null, sessionId: string | undefined): boolean {
  const connected = useListened(
    solus.connections.changes,
    () => hostId !== null && solus.connections.state(hostId)?.readiness === "ready",
  );
  const mayDrive = useListened(
    solus.threads.changes,
    () =>
      hostId !== null &&
      !!sessionId &&
      resourceAllows({ role: solus.threads.thread(hostId, sessionId)?.record.role }, "drive.prompt"),
  );
  return connected && mayDrive;
}

export const continuationTargets = new HostQuery({
  connectionFor: (hostId) => solus.connections.connection(hostId),
  connectionChanges: solus.connections.changes,
  scope: () => solus.sessionCache.scope(),
  staleTimeMs: 5_000,
  read: (connection, sessionId: string) => {
    if (connection.state.readiness !== "ready") throw new Error("Reconnect to this host.");
    return connection.api.sessionContinuationTargets({ sessionId });
  },
});
solus.registry.onHostRemoved((hostId) => continuationTargets.forgetHost(hostId));
solus.account.changes.subscribe(() => continuationTargets.forgetScope());

export function sessionSyncNames(store: ConversationStore): SessionSyncCardNames {
  const { hostId, run } = store.controller;
  return {
    sourceHost: "the last host",
    runHost: solus.connections.nameOf(hostId) ?? "this host",
    provider: AGENT_LABELS[run.provider],
  };
}
