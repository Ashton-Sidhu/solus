import { useAtomValue } from "@effect/atom-react";
import { useListened } from "@solus-mobile/app/app-context";
import { EnvironmentId } from "@t3tools/contracts";
import { Atom } from "effect/reactivity";
import { useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { threadRouteIsHydrating } from "../features/threads/thread-route-hydration";
import type { NewTaskDraftRouteParams } from "../features/threads/thread-route-state";
import { hostQueryScope, hostQueryScopeAtom } from "../state/host-query-scope";
import { useEnvironmentQuery } from "../state/query";
import { useComposerDraftProject } from "../state/use-composer-drafts";
import { solus, useSolusShellCachesRead, useSolusWorkspace } from "./runtime";
import { sessionDetailAtom } from "./session-detail";
import { linkedSessionRecord } from "./session-record";
import { waitingForSessionList } from "./workspace-state";

const noSession = Atom.make(null);
const waitingForProject = Symbol("waitingForProject");
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

export function useThreadSession(params: {
  environmentId?: string;
  threadId?: string;
  draft?: NewTaskDraftRouteParams;
  inspector?: ReactNavigation.RootParamList["Thread"]["inspector"];
}) {
  const directory = useSolusWorkspace();
  const draft = params.draft;
  const draftId = first(draft?.draftId);
  const draftProjectId = first(draft?.projectId);
  const draftEnvironmentId = first(draft?.environmentId);
  const savedProject = useComposerDraftProject(draftId);
  const savedProjectId = savedProject?.environmentId === draftEnvironmentId &&
    savedProject?.projectId === draftProjectId ? savedProject?.solusProjectId : undefined;
  const newId = useMemo(
    () => solus.newSessionId(),
    [draft?.requestId, draftId, draftProjectId, draftEnvironmentId],
  );
  const hostId =
    params.environmentId ?? draftEnvironmentId ?? directory.environments[0]?.environmentId;
  const host = hostId ? directory.hostsById[hostId] : undefined;
  const id = params.threadId ?? newId;
  const path =
    draftProjectId ??
    directory.projects.find((p) => p.environmentId === hostId)?.workspaceRoot ??
    "~";
  const solusProjectId = useListened(solus.projects.changes, () => {
    if (savedProjectId == null || !hostId) return savedProjectId;
    if (solus.projects.projectsOfFolder(hostId, path).some(({ id }) => id === savedProjectId))
      return savedProjectId;
    const host = solus.projects.hosts().find((host) => host.hostId === hostId);
    return host?.isReady && (host.status === null || host.status === "loading")
      ? waitingForProject : undefined;
  });
  const record = useSyncExternalStore(solus.threads.changes.subscribe, () =>
    hostId ? solus.threads.thread(hostId, id)?.record : undefined,
  );
  const waitingForHostList = useSyncExternalStore(
    solus.threads.changes.subscribe,
    () => !!hostId && waitingForSessionList(solus.threads.stateOf(hostId)),
  );
  const localCacheRead = useSolusShellCachesRead(hostId);
  const scope = useSyncExternalStore(solus.account.changes.subscribe, solus.sessionCache.scope);
  const [session, setSession] = useState(() => ({
    scope,
    store: hostId ? solus.openConversation(hostId, id) : null,
  }));
  const isDraft = !!draft;
  const saved = useAtomValue(hostId && !draft ? sessionDetailAtom(hostId, id) : noSession);
  const store = draft ? (session.scope === scope ? session.store : null) : saved;
  const lookup = useEnvironmentQuery(
    !draft && !store && hostId && params.threadId && localCacheRead &&
      host?.connectionState === "connected"
      ? linkedSessionRecord({ environmentId: EnvironmentId.make(hostId), input: params.threadId })
      : null,
  );
  useEffect(() => {
    if (!isDraft || !hostId) return;
    const existing = solus.openConversation(hostId, id) ?? solus.conversation(hostId, {
      newSession: { sessionId: id, workingDirectory: path, provider: solus.personal.current().activeAgent },
    });
    setSession({ scope, store: existing });
    return existing ? solus.observeConversation(existing) : undefined;
  }, [scope, hostId, id, isDraft, path]);
  useLayoutEffect(() => {
    if (!isDraft || !store || solusProjectId === undefined || solusProjectId === waitingForProject) return;
    const { controller } = store;
    if (controller.hostId !== hostId || controller.run.sessionId !== id) return;
    if (!controller.isProjectPicked || (controller.run.projectId ?? null) !== solusProjectId)
      controller.chooseProject(solusProjectId);
  }, [store, isDraft, solusProjectId, hostId, id]);
  const readScope = useAtomValue(hostId ? hostQueryScopeAtom(hostId) : noSession);
  const readTurnDiff = useMemo(() => {
    if (!store || !hostId) return null;
    return (index: number) => hostQueryScope(hostId) === readScope
      ? store.controller.readTurnDiff(index)
      : Promise.resolve(null);
  }, [store, hostId, readScope]);
  if (isDraft && !record && solusProjectId === waitingForProject) return { kind: "loading" as const };
  if (
    !store ||
    !hostId ||
    store.controller.run.sessionId !== id ||
    store.controller.hostId !== hostId
  ) {
    const isLoadingConnections = directory.state.isLoadingConnections;
    const connectionState =
      hostId && solus.connections.state(hostId)?.readiness === "reconnecting"
        ? "reconnecting"
        : (host?.connectionState ?? "available");
    const opening = draft
      ? isLoadingConnections || connectionState === "connecting" ||
        connectionState === "reconnecting" || connectionState === "connected"
      : threadRouteIsHydrating({
          isLoadingConnections,
          environmentRegistered: !!host && !!params.threadId,
          localCacheRead,
          connectionState,
          shellStatus: waitingForHostList ? "synchronizing" : "live",
          shellHasError: false,
          detailStatus: lookup.isPending ? "synchronizing" : "empty",
          detailHasError: lookup.error !== null && !lookup.isPending,
        });
    return opening
      ? { kind: "loading" as const }
      : {
          kind: "unavailable" as const,
          detail: draft
            ? directory.state.shellSnapshotError ?? undefined
            : lookup.error ?? host?.connectionError ?? undefined,
          recovery: !draft && hostId && host && params.threadId
            ? connectionState === "connected"
              ? { kind: "retry" as const, run: lookup.refresh }
              : { kind: "reconnect" as const, run: () => solus.connections.retry(hostId) }
            : undefined,
          hostId,
        };
  }
  return {
    kind: "ready" as const,
    readTurnDiff,
    store,
    hostId,
    id,
    draftKey: draftId,
    isDraft: !!draft,
    saved: !!record,
  };
}
