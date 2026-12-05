import { useAtomValue } from "@effect/atom-react";
import { Atom } from "effect/reactivity";
import type { EnvironmentId } from "@t3tools/contracts";
import { resourceAllows } from "@solus/contracts/permissions";
import { AGENT_LABELS } from "@solus/contracts/types";
import type { SessionSyncCardNames } from "@solus/client-core/session-sync-card";
import type { ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { continueBlock } from "@solus-mobile/features/conversation/lib/session-continuation";
import { atomFromConversation } from "./session-detail";
import { hostQuery } from "./host-query";
import { solus, solusDirectoryAtom } from "./runtime";


const continuationAtom = atomFromConversation((store) => () => store.controller.continuation);
const blockOf = (store: ConversationStore) =>
  continueBlock({
    continuation: store.controller.continuation,
    mayDrive: store.controller.mayDrive,
    hasUnsentPrompts: store.controller.hasUnsentPrompts,
  });
const blockAtom = atomFromConversation((store) => () => blockOf(store));

const openBlockAtom = Atom.family((hostId: string) =>
  Atom.family((sessionId: string) =>
    Atom.make((get) => {
      const store = solus.openConversation(hostId, sessionId);
      if (!store) {
        get.addFinalizer(solus.threads.changes.subscribe(() => get.refreshSelf()));
        return null;
      }
      get.addFinalizer(store.meta.subscribe(() => get.setSelf(blockOf(store))));
      return blockOf(store);
    }).pipe(Atom.setIdleTTL(0)),
  ),
);

export function useSessionContinuation(hostId: string, sessionId: string) {
  return useAtomValue(continuationAtom(hostId, sessionId)) ?? null;
}

const NO_BLOCK = Atom.make(null);

export function useContinueBlock(hostId: string, sessionId: string, enabled = true) {
  return useAtomValue(enabled ? blockAtom(hostId, sessionId) : NO_BLOCK) ?? null;
}

export function useOpenContinueBlock(hostId: EnvironmentId | null, sessionId: string | undefined) {
  return useAtomValue(hostId !== null && sessionId ? openBlockAtom(hostId)(sessionId) : NO_BLOCK) ?? null;
}

export function useCanContinueOnHost(hostId: EnvironmentId | null, sessionId: string | undefined): boolean {
  return useAtomValue(
    solusDirectoryAtom,
    (directory) =>
      hostId !== null &&
      !!sessionId &&
      directory.listHosts.connectedEnvironmentIds.has(hostId) &&
      resourceAllows({ role: solus.threads.thread(hostId, sessionId)?.record.role }, "drive.prompt"),
  );
}

export const continuationTargetsQuery = hostQuery(async (hostId, sessionId: string) => {
  const connection = solus.connections.connection(hostId);
  if (connection?.state.readiness !== "ready") throw new Error("Reconnect to this host.");
  return connection.api.sessionContinuationTargets({ sessionId });
}, 5_000);

export function sessionSyncNames(store: ConversationStore): SessionSyncCardNames {
  const { hostId, run } = store.controller;
  return {
    sourceHost: "the last host",
    runHost: solus.registry.host(hostId)?.label ?? "this host",
    provider: AGENT_LABELS[run.provider],
  };
}
