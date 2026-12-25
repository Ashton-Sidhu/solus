import { useListened } from "@solus-mobile/app/app-context";
import { errorDisplayMessage } from "@solus-mobile/lib/error-message";
import { useSessionStore } from "@solus-mobile/features/conversation/use-session-store";
import { useCallback, useEffect, useLayoutEffect, useMemo, useState, useSyncExternalStore } from "react";
import { threadRouteIsHydrating } from "./thread-route-hydration";
import { draftRouteIdentity, type NewTaskDraftRouteParams } from "./thread-route-state";
import { hostConnectionView, hostReadScope, useHostReadScope } from "./session-screen-answers";
import { m } from "../../i18n/messages";
import { useComposerDraftProject } from "./composer-drafts";
import { isWaitingForSessionList } from "@solus-mobile/features/workspace/hosts-state";
import { folderChoices, hostRows, hostsState } from "../layout/workspace/host-stores";
import { solus, useSolusShellCachesRead } from "../../runtime";
import { rememberSession } from "./session-record";

function useSessionLookup(hostId: string | null, sessionId: string | null) {
  const [attempt, setAttempt] = useState(0);
  const key = hostId && sessionId ? `${hostId}\0${sessionId}\0${attempt}` : null;
  const [result, setResult] = useState<{ readonly key: string | null; readonly error: string | null }>({ key: null, error: null });
  useEffect(() => {
    if (!hostId || !sessionId || !key) return;
    let current = true;
    void rememberSession(hostId, sessionId).then(
      () => { if (current) setResult({ key, error: null }); },
      (error: unknown) => {
        if (current) setResult({ key, error: errorDisplayMessage(error, m) ?? "This session is unavailable on this host." });
      },
    );
    return () => { current = false; };
  }, [hostId, sessionId, key]);
  const refresh = useCallback(() => setAttempt((count) => count + 1), []);
  return {
    isPending: key !== null && result.key !== key,
    error: key !== null && result.key === key ? result.error : null,
    refresh,
  };
}
const waitingForProject = Symbol("waitingForProject");
const first = (value: string | string[] | undefined) => (Array.isArray(value) ? value[0] : value);

function createDraftSession(identity: string | null) {
  return { identity, id: identity === null ? "" : solus.newSessionId() };
}

export function useThreadSession(params: {
  environmentId?: string;
  threadId?: string;
  draft?: NewTaskDraftRouteParams;
  inspector?: ReactNavigation.RootParamList["Thread"]["inspector"];
}) {
  const firstHostId = useListened(hostRows.changes, () => hostRows.rows()[0]?.hostId);
  const summary = useListened(hostsState.changes, hostsState.summary);
  const draft = params.draft;
  const draftId = first(draft?.draftId);
  const draftProjectId = first(draft?.projectId);
  const draftEnvironmentId = first(draft?.environmentId);
  const savedProject = useComposerDraftProject(draftId);
  const savedProjectId = savedProject?.environmentId === draftEnvironmentId &&
    savedProject?.projectId === draftProjectId ? savedProject?.solusProjectId : undefined;
  // The detail pane survives route changes. Keep the ID in state for exactly one draft.
  const identity = draft && !params.threadId ? draftRouteIdentity(draft) : null;
  const [created, setCreated] = useState(() => createDraftSession(identity));
  if (created.identity !== identity) setCreated(createDraftSession(identity));
  const hostId =
    params.environmentId || draftEnvironmentId || firstHostId;
  const host = useListened(hostRows.changes, () => (hostId ? hostRows.row(hostId) : undefined));
  const id = params.threadId || created.id;
  const firstFolderPath = useListened(folderChoices.changes, () =>
    hostId ? folderChoices.choicesOf(hostId)[0]?.folder.path : undefined,
  );
  const path = draftProjectId || firstFolderPath || "~";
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
    () => !!hostId && isWaitingForSessionList(solus.threads.stateOf(hostId)),
  );
  const localCacheRead = useSolusShellCachesRead(hostId);
  const scope = useSyncExternalStore(solus.account.changes.subscribe, solus.sessionCache.scope);
  const [session, setSession] = useState(() => ({
    scope,
    store: hostId ? solus.openConversation(hostId, id) : null,
  }));
  const isDraft = !!draft;
  const savedSessionId = !draft && params.threadId ? params.threadId : null;
  const saved = useSessionStore(solus, hostId && savedSessionId ? hostId : null, hostId ? savedSessionId : null);
  const store = draft ? (session.scope === scope ? session.store : null) : saved;
  const lookup = useSessionLookup(
    !draft && !store && hostId && params.threadId && localCacheRead &&
      host?.readiness === "ready" ? hostId : null,
    params.threadId ?? null,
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
  const readScope = useHostReadScope(hostId ?? "");
  const readTurnDiff = useMemo(() => {
    if (!store || !hostId) return null;
    return (index: number) => hostReadScope(hostId) === readScope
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
    const isLoadingConnections = summary.isLoading;
    const connectionState =
      hostId && solus.connections.state(hostId)?.readiness === "reconnecting"
        ? "reconnecting"
        : hostId && host ? hostConnectionView(hostId).phase : "available";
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
            ? summary.sessionListError ?? undefined
            : lookup.error ?? host?.problem ?? undefined,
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
