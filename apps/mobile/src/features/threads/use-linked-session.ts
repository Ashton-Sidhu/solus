import type { HostApi } from "@solus/client-core/host-api";
import { useListened } from "@solus-mobile/app/app-context";
import type { ConversationMeta, ConversationStore } from "@solus-mobile/features/conversation/conversation-store";
import { TranscriptModel } from "@solus-mobile/features/conversation/lib/transcript-model";
import { useSessionStore } from "@solus-mobile/features/conversation/use-session-store";
import { keptOnHostText } from "@solus-mobile/features/threads/cloud-history";
import { useEffect, useMemo, useState, useSyncExternalStore } from "react";
import { useHostReadScope } from "./session-screen-answers";
import { useTranscriptCopyScope } from "./rows/read-only-feed";
import type { FeedRowScope } from "./rows/feed-row-scope";
import { solus } from "../../runtime";
import { rememberSession } from "./session-record";
import { usePairingHolders } from "../connection/use-pairing-holders";

export interface LinkedSessionTarget {
  readonly viaEnvironmentId: string;
  readonly environmentId: string;
  readonly threadId: string;
  readonly label: string;
  readonly title: string | null;
}

const subscribeNothing = () => () => {};

function readyApi(hostId: string): HostApi | null {
  const connection = solus.connections.existing(hostId);
  return connection?.state.readiness === "ready" ? connection.api : null;
}

function useMetaValue<T>(store: ConversationStore | null, select: (meta: ConversationMeta) => T, fallback: T): T {
  const read = () => (store ? select(store.metaSnapshotOf()) : fallback);
  return useSyncExternalStore(store?.meta.subscribe ?? subscribeNothing, read, read);
}

const selectPhaseKind = (meta: ConversationMeta) => meta.phase.kind;
const selectPhaseError = (meta: ConversationMeta) => (meta.phase.kind === "error" ? meta.phase.message : null);
const selectWorking = (meta: ConversationMeta) => meta.status === "running";
const selectHasOlder = (meta: ConversationMeta): boolean | null => meta.history.hasMoreHistory;
const selectPaging = (meta: ConversationMeta): boolean | null => meta.history.loading;
const selectHistoryFailed = (meta: ConversationMeta) => !!meta.history.error;

interface Relay {
  readonly via: HostApi;
  readonly scope: string;
  readonly parentSessionId?: string;
  readonly isLinked: boolean;
}

interface Copy {
  readonly scope: string;
  readonly cloud: typeof solus.cloudSessions.connection;
  readonly id: string;
  readonly relay?: Relay;
  readonly model?: TranscriptModel;
  readonly title?: string | null;
  readonly error?: string;
  readonly historyFailed?: boolean;
  readonly paging?: boolean;
}

interface RecordRead {
  readonly key: string;
  readonly error: string | null;
}

export function useLinkedSession(target: LinkedSessionTarget, active: boolean, parentSessionId?: string) {
  const { environmentId, threadId } = target;
  const scope = useHostReadScope(environmentId);
  const sourceScope = useHostReadScope(target.viaEnvironmentId);
  const via = useListened(solus.connections.changes, () => readyApi(target.viaEnvironmentId));
  const connected = useListened(solus.connections.changes, () => readyApi(environmentId) !== null);
  const isLinked = usePairingHolders().some(({ info, snapshot }) => info.hostId === target.viaEnvironmentId &&
    snapshot?.hosts.some(({ listing }) => listing.hostId === environmentId));
  const record = useListened(solus.threads.changes, () => solus.threads.thread(environmentId, threadId)?.record ?? null);
  const recordKey = `${scope}\0${environmentId}\0${threadId}`;
  const [recordRead, setRecordRead] = useState<RecordRead | null>(null);
  const [recordAttempt, setRecordAttempt] = useState(0);
  useEffect(() => {
    if (!connected || !active || record) return;
    let current = true;
    rememberSession(environmentId, threadId).then(
      () => {
        if (current) setRecordRead({ key: recordKey, error: null });
      },
      (error: unknown) => {
        if (current) setRecordRead({ key: recordKey, error: error instanceof Error ? error.message : String(error) });
      },
    );
    return () => {
      current = false;
    };
  }, [connected, active, record, environmentId, threadId, recordKey, recordAttempt]);
  const recordError = !record && recordRead?.key === recordKey ? recordRead.error : null;
  const store = useSessionStore(solus, connected && record ? environmentId : null, connected && record ? threadId : null);
  const phaseKind = useMetaValue(store, selectPhaseKind, null);
  const phaseError = useMetaValue(store, selectPhaseError, null);
  const working = useMetaValue(store, selectWorking, false);
  const storeHasOlder = useMetaValue(store, selectHasOlder, null);
  const storePaging = useMetaValue(store, selectPaging, null);
  const storeHistoryFailed = useMetaValue(store, selectHistoryFailed, false);
  const readHasItems = () => (store ? store.orderSnapshot().length > 0 : false);
  const storeHasItems = useSyncExternalStore(store?.order.subscribe ?? subscribeNothing, readHasItems, readHasItems);
  const cloud = useListened(solus.cloudSessions.changes, () => solus.cloudSessions.connection);
  const provider = useListened(solus.cloudSessions.changes, () => solus.cloudSessions.recordFor(threadId)?.provider);
  const keptOnHost = useListened(solus.cloudSessions.changes, () => solus.cloudSessions.isKeptOnHost(threadId));
  const [attempt, setAttempt] = useState(0);
  const [copy, setCopy] = useState<Copy>();
  const mirror =
    !connected && copy?.scope === scope && copy.id === threadId && copy.cloud === cloud &&
      (!copy.relay || (copy.relay.via === via && copy.relay.scope === sourceScope &&
        copy.relay.parentSessionId === parentSessionId && copy.relay.isLinked === isLinked))
      ? copy
      : undefined;
  useEffect(() => {
    if (connected || !active || ((!cloud || !provider) && (!via || (!parentSessionId && !isLinked)))) return;
    let current = true;
    const read = async () => {
      const relay: Relay | undefined = via && (parentSessionId || isLinked)
        ? { via, scope: sourceScope, parentSessionId, isLinked }
        : undefined;
      try {
        if (cloud && provider) {
          try {
            const model = await solus.cloudHistory.read(threadId, provider);
            if (model.order.length > 0 || !relay) {
              if (current) setCopy({ scope, cloud, id: threadId, model });
              return;
            }
          } catch (error) {
            if (!relay) throw error;
          }
        }
        if (!current || !relay) return;
        const model = new TranscriptModel(threadId);
        const page = relay.isLinked
          ? await relay.via.hostsLinkedSessionPage(environmentId, threadId, null, 12)
          : { page: await relay.via.sessionLineageHistory(relay.parentSessionId!, threadId, undefined, 12), meta: null };
        model.prependHistory(page.page);
        if (current) setCopy({ scope, cloud, id: threadId, model, relay, title: page.meta?.customTitle ?? page.meta?.slug });
      } catch {
        if (current) setCopy({ scope, cloud, id: threadId, relay, error: "Could not read this session." });
      }
    };
    void read();
    return () => {
      current = false;
    };
  }, [scope, sourceScope, cloud, provider, connected, via, parentSessionId, isLinked, environmentId, active, threadId, attempt]);

  const copyScope = useTranscriptCopyScope(environmentId, threadId, store ? null : mirror?.model);
  const cloudScope = useMemo(() => {
    const model = mirror?.model;
    if (!copyScope || !model || !cloud || mirror.relay) return copyScope;
    return {
      ...copyScope,
      async revealWork(ids: readonly string[]) {
        const ready = await model.revealWork(ids, request => solus.cloudHistory.workDetails(model, request),
          () => solus.cloudSessions.connection === cloud);
        if (ready) copyScope.feed.refreshCopy();
        return ready;
      },
    };
  }, [copyScope, cloud, mirror?.model, mirror?.relay]);
  const storeScope = useMemo<FeedRowScope | null>(
    () => store && { hostId: environmentId, sessionId: threadId, items: store, feed: store.feed, store },
    [store, environmentId, threadId],
  );
  const hasItems = store ? storeHasItems : (mirror?.model?.order.length ?? 0) > 0;

  const loadEarlier = async () => {
    if (store) return store.controller.loadOlder();
    if (!mirror?.model || mirror.paging) return;
    const pending = { ...mirror, paging: true, historyFailed: false };
    setCopy(pending);
    try {
      const relay = mirror.relay;
      const cursor = mirror.model.olderCursor;
      if (relay && cursor) {
        const page = relay.isLinked
          ? (await relay.via.hostsLinkedSessionPage(environmentId, threadId, cursor, 12)).page
          : await relay.via.sessionLineageHistory(relay.parentSessionId!, threadId, cursor, 12);
        mirror.model.prependHistory(page);
      } else await solus.cloudHistory.readOlder(mirror.model);
      setCopy((current) => (current === pending ? { ...pending, paging: false } : current));
    } catch {
      setCopy((current) =>
        current === pending ? { ...pending, paging: false, historyFailed: true } : current,
      );
    }
  };
  return {
    connected,
    relayed: !!mirror?.relay,
    canOpen: !!store && store.controller.mayDrive,
    scope: storeScope ?? cloudScope,
    ready: !!mirror?.model || phaseKind === "ready" || hasItems,
    title: (record ? record.customTitle ?? record.title : undefined) ?? mirror?.title,
    working,
    hasOlder: storeHasOlder ?? !!mirror?.model?.olderCursor,
    paging: storePaging ?? mirror?.paging,
    historyFailed: storeHistoryFailed || !!mirror?.historyFailed,
    error:
      recordError ??
      phaseError ??
      mirror?.error ??
      (!connected && (!cloud || !provider) && (!via || (!parentSessionId && !isLinked))
        ? keptOnHost ? keptOnHostText() : "Connect to the host to read this session."
        : null),
    retry: () => {
      if (store) void store.controller.load();
      else if (connected) setRecordAttempt((n) => n + 1);
      else setAttempt((n) => n + 1);
    },
    loadEarlier,
  };
}
