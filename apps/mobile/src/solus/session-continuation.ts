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

/**
 * Continue on another host (docs/plans/continue-on-another-host.md §7). The
 * thread's conversation holds the continuation that its host reports; the
 * entry points, the sheet, the card, and the notice read it from there.
 */

const continuationAtom = atomFromConversation((store) => () => store.controller.continuation);
const blockOf = (store: ConversationStore) =>
  continueBlock({
    continuation: store.controller.continuation,
    mayDrive: store.controller.mayDrive,
    hasUnsentPrompts: store.controller.hasUnsentPrompts,
  });
const blockAtom = atomFromConversation((store) => () => blockOf(store));

/**
 * The block of a conversation that this phone has open already, read without
 * opening one: a list row must not watch its session. A session with no open
 * conversation has no block here; its sheet reads the continuation and
 * disables its hosts.
 */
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

/** The session's continuation, as its host reports it; null for none or a closed conversation. */
export function useSessionContinuation(hostId: string, sessionId: string) {
  return useAtomValue(continuationAtom(hostId, sessionId)) ?? null;
}

const NO_BLOCK = Atom.make(null);

/** Why the open session cannot start a continuation now; null when it can. A draft or no session (`enabled` false) reads no conversation. */
export function useContinueBlock(hostId: string, sessionId: string, enabled = true) {
  return useAtomValue(enabled ? blockAtom(hostId, sessionId) : NO_BLOCK) ?? null;
}

/** Why a session list row cannot start a continuation now, from its open conversation; null when none is open or it can. */
export function useOpenContinueBlock(hostId: EnvironmentId | null, sessionId: string | undefined) {
  return useAtomValue(hostId !== null && sessionId ? openBlockAtom(hostId)(sessionId) : NO_BLOCK) ?? null;
}

/**
 * A row of the session list offers the entry when its host is connected and the
 * person may prompt the session. The row opens no conversation: the sheet reads
 * the continuation and disables its hosts while one is under way.
 */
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

/**
 * The hosts the session's host reaches for this person, each with its reason when it
 * cannot take the session, and the changed files that would stay on the session's host.
 */
export const continuationTargetsQuery = hostQuery(async (hostId, sessionId: string) => {
  const connection = solus.connections.connection(hostId);
  if (connection?.state.readiness !== "ready") throw new Error("Reconnect to this host.");
  return connection.api.sessionContinuationTargets({ sessionId });
}, 5_000);

/** The names a `sync` setup step speaks in. The phone does not know which host had the newest turn. */
export function sessionSyncNames(store: ConversationStore): SessionSyncCardNames {
  const { hostId, run } = store.controller;
  return {
    sourceHost: "the last host",
    runHost: solus.registry.host(hostId)?.label ?? "this host",
    provider: AGENT_LABELS[run.provider],
  };
}
