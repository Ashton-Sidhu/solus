import type { AgentActivity } from "@solus/contracts/agent-activity";
import type { AttentionEntry } from "@solus/contracts/attention-types";
import type { HostApi } from "@solus/client-core/host-api";
import type { HostEventSubscriber } from "@solus/client-core/host-event-subscriber";
import { completeSessionTree, type SessionCompletionTarget } from "@solus/client-core/session-completion";
import { HostUnreachableError } from "@solus/client-core/rpc-error";
import { queuedChangeFor, SessionListOutbox, waitsForHost } from "@solus/client-core/session-list-outbox";
import type { SessionPullRequestState, SessionPullRequestWatchOutcome } from "@solus/contracts/session-pull-requests";
import { EMPTY_SESSION_VIEW, UNSETTLED_SESSION_STATE, type SessionChange, type SessionState, type SessionView } from "@solus/contracts/session-state";
import { sessionExecutionStatus, type SessionExecution } from "@solus/contracts/session-execution";
import type { PinnedSession, SessionStatus } from "@solus/contracts/types";

import { Listeners } from "../../lib/listeners";
import type { KeyValueStore } from "../../platform/ports";
import type { SessionShellRow } from "@solus/contracts/session-shell";
import { shellPins } from "./session-shell";
import { threadKey, type SolusThreadShell } from "./thread-directory";
import { resolveThreadListV2Status, type ThreadListV2Facts } from "./threadListV2";


export interface ThreadListConnection {
  readonly api: Pick<
    HostApi,
    | "listAttention"
    | "pinnedSessionsList"
    | "togglePinnedSession"
    | "sessionPullRequests"
    | "sessionPullRequestPut"
    | "sessionPullRequestDelete"
    | "sessionPullRequestWatch"
    | "sessionRecordList"
    | "sessionRecordGet"
    | "sessionUpdate"
    | "setSessionTitle"
    | "setSessionReadState"
  >;
  readonly events: Pick<HostEventSubscriber, "subscribe">;
  onReset(listener: () => void): () => void;
}

export interface ThreadListShelfExpansion {
  readonly snoozed: boolean;
  readonly settled: boolean;
}

const SHELF_EXPANSION_KEY = "solus.mobile.threadListShelves";

function readShelfExpansion(raw: string | null): ThreadListShelfExpansion {
  try {
    const value: unknown = raw ? JSON.parse(raw) : null;
    if (value && typeof value === "object" && "snoozed" in value && "settled" in value) {
      return { snoozed: value.snoozed === true, settled: value.settled === true };
    }
  } catch {
  }
  return { snoozed: false, settled: false };
}

const EMPTY_FACTS: ThreadListV2Facts = {
  states: new Map(),
  views: new Map(),
  liveStatus: new Map(),
  pullRequests: new Map(),
};

export type ListChangeDelivery = "sent" | "queued";

export class ThreadListState {
  readonly changes = new Listeners();
  private readonly pins = new Map<string, PinnedSession>();
  private readonly attention = new Map<string, AttentionEntry>();
  private readonly attentionReads = new Map<string, symbol>();
  private readonly prReads = new Map<string, symbol>();
  private readonly pinRequests = new Map<string, number>();
  private readonly states = new Map<string, SessionState>();
  private readonly views = new Map<string, SessionView>();
  private readonly executions = new Map<string, SessionExecution>();
  private readonly liveStatus = new Map<string, SessionStatus>();
  private readonly pendingQuestions = new Set<string>();
  private readonly awaitingApprovals = new Set<string>();
  private readonly agentActivity = new Map<string, AgentActivity>();
  private readonly statusSince = new Map<string, number>();
  private readonly readRequests = new Map<string, symbol>();
  private readonly viewedAt = new Map<string, number | null>();
  private readonly pullRequests = new Map<string, SessionPullRequestState>();
  private readonly watched = new WeakSet<ThreadListConnection>();
  private snapshot: ThreadListV2Facts = EMPTY_FACTS;
  private lastRowChange?: { previous: ThreadListV2Facts; keys: string[] };
  private expansion: ThreadListShelfExpansion;
  private readonly outbox: SessionListOutbox;
  private readonly sendingTo = new Set<string>();

  constructor(
    private readonly connectionFor: (hostId: string) => ThreadListConnection | null,
    private readonly storage: KeyValueStore,
    private readonly isReady: (hostId: string) => boolean = (hostId) => connectionFor(hostId) !== null,
  ) {
    this.expansion = readShelfExpansion(storage.getItem(SHELF_EXPANSION_KEY));
    this.outbox = new SessionListOutbox(() => storage);
  }

  facts = (): ThreadListV2Facts => this.snapshot;

  changedKeys(previous: ThreadListV2Facts): readonly string[] | undefined {
    if (previous === this.snapshot) return [];
    return previous === this.lastRowChange?.previous ? this.lastRowChange.keys : undefined;
  }

  shelfExpansion = (): ThreadListShelfExpansion => this.expansion;

  toggleShelf(shelf: keyof ThreadListShelfExpansion): void {
    this.expansion = { ...this.expansion, [shelf]: !this.expansion[shelf] };
    this.storage.setItem(SHELF_EXPANSION_KEY, JSON.stringify(this.expansion));
    this.changes.notify();
  }

  follow(hostId: string, opening?: Promise<readonly AttentionEntry[] | undefined>): void {
    const connection = this.connectionFor(hostId);
    if (!connection) return;
    this.watch(hostId, connection);
    const read = Symbol();
    this.attentionReads.set(hostId, read);
    const attention = opening ? opening.then(entries => entries ?? connection.api.listAttention()) : connection.api.listAttention();
    void attention.then(entries => {
      if (this.attentionReads.get(hostId) === read && this.connectionFor(hostId) === connection)
        this.receiveAttention(hostId, entries);
    }, () => {});
  }

  private readonly pendingResetHosts = new Set<string>();

  receiveShell(hostId: string, rows: readonly SessionShellRow[], live: boolean): void {
    const connection = this.connectionFor(hostId);
    if (connection) this.watch(hostId, connection);
    const wasReset = live && this.pendingResetHosts.delete(hostId);
    if (wasReset) {
      this.dropHostEntries(this.liveStatus, hostId);
      this.dropHostEntries(this.executions, hostId);
      this.dropHostEntries(this.pendingQuestions, hostId);
      this.dropHostEntries(this.awaitingApprovals, hostId);
      this.dropHostEntries(this.agentActivity, hostId);
      this.dropHostEntries(this.statusSince, hostId);
      this.dropHostEntries(this.viewedAt, hostId);
      this.dropHostEntries(this.states, hostId);
      this.dropHostEntries(this.views, hostId);
      this.dropHostEntries(this.pullRequests, hostId);
      this.dropHostEntries(this.attention, hostId);
    }
    this.showQueued(hostId, rows);
    this.syncShellPins(hostId, rows);
    this.syncShellAttention(hostId, rows);
    if (live) this.syncShellActivity(hostId, rows);
    if (wasReset) this.publish();
  }

  private countHostKeys(map: ReadonlyMap<string, unknown>, prefix: string): number {
    let count = 0;
    for (const key of map.keys()) if (key.startsWith(prefix)) count++;
    return count;
  }

  private syncShellPins(hostId: string, rows: readonly SessionShellRow[]): void {
    let count = 0;
    let differs = false;
    for (const { record, pinnedAt } of rows) {
      if (pinnedAt === null) continue;
      count++;
      if (!differs && this.pins.get(threadKey(hostId, record.sessionId))?.pinnedAt !== pinnedAt) differs = true;
    }
    if (!differs && this.countHostKeys(this.pins, threadKey(hostId, "")) === count) return;
    this.pinRequests.set(hostId, (this.pinRequests.get(hostId) ?? 0) + 1);
    this.restorePins(hostId, shellPins(hostId, rows));
  }

  private syncShellAttention(hostId: string, rows: readonly SessionShellRow[]): void {
    let count = 0;
    let differs = false;
    for (const { record, attention } of rows) {
      if (attention === null) continue;
      count++;
      const old = this.attention.get(threadKey(hostId, record.sessionId));
      if (!old || old.since !== attention.since || old.kind !== attention.kind) differs = true;
    }
    if (!differs && this.countHostKeys(this.attention, threadKey(hostId, "")) === count) return;
    this.receiveAttention(hostId, rows.flatMap((row) => (row.attention ? [row.attention] : [])));
  }

  private syncShellActivity(hostId: string, rows: readonly SessionShellRow[]): void {
    const keys: string[] = [];
    for (const { record, agentActivity } of rows) {
      const key = threadKey(hostId, record.sessionId);
      const held = this.agentActivity.get(key) ?? null;
      if (held === agentActivity) continue;
      if (agentActivity === null) this.agentActivity.delete(key);
      else this.agentActivity.set(key, agentActivity);
      keys.push(key);
    }
    if (!keys.length) return;
    this.lastRowChange = { previous: this.snapshot, keys };
    this.snapshot = { ...this.snapshot, agentActivity: new Map(this.agentActivity) };
    this.changes.notify();
  }

  private receiveAttention(hostId: string, entries: readonly AttentionEntry[]): void {
    this.attentionReads.delete(hostId);
    const prior = this.snapshot.attention;
    const keys = new Set<string>();
    for (const key of this.attention.keys()) {
      if (key.startsWith(threadKey(hostId, ""))) keys.add(key);
    }
    this.dropHostEntries(this.attention, hostId);
    for (const entry of entries) {
      const key = threadKey(hostId, entry.sessionId);
      this.attention.set(key, entry);
      const old = prior?.get(key);
      if (old?.since === entry.since && old.kind === entry.kind) keys.delete(key);
      else keys.add(key);
    }
    if (!keys.size) return;
    this.lastRowChange = { previous: this.snapshot, keys: [...keys] };
    this.snapshot = { ...this.snapshot, attention: new Map(this.attention) };
    this.changes.notify();
  }

  async loadPins(hostId: string, opening?: Promise<readonly PinnedSession[] | undefined>): Promise<readonly PinnedSession[]> {
    const connection = this.requireConnection(hostId);
    const request = (this.pinRequests.get(hostId) ?? 0) + 1;
    this.pinRequests.set(hostId, request);
    const pins = opening ? await opening : await connection.api.pinnedSessionsList();
    if (!pins) return [];
    if (this.connectionFor(hostId) !== connection || this.pinRequests.get(hostId) !== request) return pins;
    this.restorePins(hostId, pins);
    return pins;
  }

  restorePins(hostId: string, pins: readonly PinnedSession[]): void {
    this.dropHostEntries(this.pins, hostId);
    for (const pin of pins) this.pins.set(threadKey(hostId, pin.sessionId), { ...pin, serverId: hostId });
    this.publish();
  }

  async togglePin(thread: SolusThreadShell): Promise<void> {
    const connection = this.requireConnection(thread.hostId);
    const existing = this.pins.get(thread.key);
    const pin: PinnedSession = existing ?? {
      sessionId: thread.record.sessionId,
      serverId: thread.hostId,
      provider: thread.record.provider,
      title: thread.record.customTitle ?? thread.record.title ?? "Session",
      cwd: thread.record.cwd ?? thread.record.projectPath,
      pinnedAt: Date.now(),
    };
    if (existing) this.pins.delete(thread.key);
    else this.pins.set(thread.key, pin);
    this.publish();
    try {
      await connection.api.togglePinnedSession(pin);
    } catch (error) {
      if (this.connectionFor(thread.hostId) === connection) {
        if (existing) this.pins.set(thread.key, existing);
        else this.pins.delete(thread.key);
        this.publish();
      }
      throw error;
    }
  }

  async completeTree(hostId: string, sessionId: string, checkScope?: () => void): Promise<SessionCompletionTarget[]> {
    try {
      return await completeSessionTree({ serverId: hostId, sessionId }, {
        apiFor: (serverId) => {
          const connection = this.connectionFor(serverId);
          if (!connection) throw new HostUnreachableError(serverId);
          return connection.api;
        },
        childHome: (serverId, child) => child.runnerHostId ?? serverId,
        settle: async (target) => { await this.setSettled(target.serverId, target.sessionId, true); },
        checkScope,
      });
    } catch (error) {
      if (!waitsForHost(error) || this.isReady(hostId)) throw error;
      await this.setSettled(hostId, sessionId, true);
      return [{ serverId: hostId, sessionId }];
    }
  }

  isQueued(hostId: string, sessionId: string): boolean {
    return this.outbox.pending(hostId, sessionId) !== undefined;
  }

  async sendQueued(hostId: string): Promise<void> {
    if (this.sendingTo.has(hostId)) return;
    this.sendingTo.add(hostId);
    try {
      for (const { sessionId } of this.outbox.entriesFor(hostId)) {
        const connection = this.connectionFor(hostId);
        if (!connection) return;
        const entry = this.outbox.take(hostId, sessionId);
        if (!entry) continue;
        try {
          const record = await connection.api.sessionRecordGet(sessionId);
          const change = queuedChangeFor(entry, record);
          if (change.settled === true) await this.completeTree(hostId, sessionId);
          else if (change.settled === false) await this.setSettled(hostId, sessionId, false);
          if (change.archived !== undefined) await this.setArchived(hostId, sessionId, change.archived);
          if (this.outbox.pending(hostId, sessionId)) {
            this.outbox.queue(hostId, sessionId, entry, entry.queuedAt);
            return;
          }
          if (change.settled === undefined && change.archived === undefined) {
            this.write(this.states, hostId, connection, sessionId, record?.state ?? UNSETTLED_SESSION_STATE);
            this.write(this.views, hostId, connection, sessionId, record?.view ?? EMPTY_SESSION_VIEW);
          }
        } catch (error) {
          if (waitsForHost(error)) this.outbox.queue(hostId, sessionId, entry, entry.queuedAt);
        }
      }
    } finally {
      this.sendingTo.delete(hostId);
    }
  }

  forgetQueued(hostId: string): void {
    this.outbox.forgetHost(hostId);
  }

  private showQueued(hostId: string, rows: readonly SessionShellRow[]): void {
    const queued = this.outbox.entriesFor(hostId);
    if (!queued.length) return;
    for (const entry of queued) {
      const key = threadKey(hostId, entry.sessionId);
      const view = { ...(this.views.get(key) ?? rows.find((row) => row.record.sessionId === entry.sessionId)?.record.view ?? EMPTY_SESSION_VIEW) };
      if (entry.settled !== undefined) view.settledAt = entry.settled ? view.settledAt ?? entry.queuedAt : null;
      if (entry.archived !== undefined) view.archivedAt = entry.archived ? view.archivedAt ?? entry.queuedAt : null;
      this.views.set(key, view);
      if (entry.settled === false) this.states.set(key, UNSETTLED_SESSION_STATE);
    }
    this.publish();
  }

  async setSettled(hostId: string, sessionId: string, settled: boolean): Promise<ListChangeDelivery> {
    const connection = this.connectionFor(hostId);
    if (connection) this.watch(hostId, connection);
    const key = threadKey(hostId, sessionId);
    const previousState = this.states.get(key);
    const previousView = this.views.get(key);
    this.views.set(key, { ...(previousView ?? EMPTY_SESSION_VIEW), settledAt: settled ? Date.now() : null });
    if (!settled) this.states.set(key, UNSETTLED_SESSION_STATE);
    this.publish();
    const restoreState = () => {
      if (previousState) this.states.set(key, previousState);
      else this.states.delete(key);
    };
    try {
      if (!connection) throw new HostUnreachableError(hostId);
      const { state, view } = await connection.api.sessionUpdate(sessionId, { settled });
      if (this.connectionFor(hostId) !== connection) return "sent";
      if (state) this.write(this.states, hostId, connection, sessionId, state);
      else if (!settled) restoreState();
      if (view) this.write(this.views, hostId, connection, sessionId, view);
      this.publish();
      return "sent";
    } catch (error) {
      if (waitsForHost(error) && this.outbox.queue(hostId, sessionId, { settled })) return "queued";
      if (this.connectionFor(hostId) !== connection) throw error;
      restoreState();
      if (previousView) this.views.set(key, previousView);
      else this.views.delete(key);
      this.publish();
      throw error;
    }
  }

  async snooze(hostId: string, sessionId: string, until: number | null): Promise<void> {
    const connection = this.requireConnection(hostId);
    this.watch(hostId, connection);
    const key = threadKey(hostId, sessionId);
    const previousView = this.views.get(key);
    this.views.set(key, { ...(previousView ?? EMPTY_SESSION_VIEW), snoozedUntil: until });
    this.publish();
    try {
      const { view } = await connection.api.sessionUpdate(sessionId, { snoozedUntil: until });
      this.write(this.views, hostId, connection, sessionId, view ?? null);
    } catch (error) {
      if (this.connectionFor(hostId) === connection) {
        if (previousView) this.views.set(key, previousView);
        else this.views.delete(key);
        this.publish();
      }
      throw error;
    }
  }

  async setArchived(hostId: string, sessionId: string, archived: boolean): Promise<ListChangeDelivery> {
    const connection = this.connectionFor(hostId);
    if (connection) this.watch(hostId, connection);
    const key = threadKey(hostId, sessionId);
    const previousView = this.views.get(key);
    this.views.set(key, { ...(previousView ?? EMPTY_SESSION_VIEW), archivedAt: archived ? Date.now() : null });
    this.publish();
    try {
      if (!connection) throw new HostUnreachableError(hostId);
      const { view } = await connection.api.sessionUpdate(sessionId, { archived });
      if (archived) this.removePin(hostId, sessionId);
      this.write(this.views, hostId, connection, sessionId, view ?? null);
      return "sent";
    } catch (error) {
      if (waitsForHost(error) && this.outbox.queue(hostId, sessionId, { archived })) return "queued";
      if (previousView) this.views.set(key, previousView);
      else this.views.delete(key);
      this.publish();
      throw error;
    }
  }

  async setListControls(hostId: string, sessionId: string, change: Pick<SessionChange, "pinOrderKey" | "activeOrderKey" | "autoSettle">): Promise<void> {
    const connection = this.requireConnection(hostId);
    this.watch(hostId, connection);
    const {view, state} = await connection.api.sessionUpdate(sessionId, change);
    if (state) this.write(this.states, hostId, connection, sessionId, state);
    if (view) this.write(this.views, hostId, connection, sessionId, view);
  }

  async markRead(hostId: string, sessionId: string, read: boolean, observedAt = 0): Promise<void> {
    const connection = this.requireConnection(hostId);
    this.watch(hostId, connection);
    const key = threadKey(hostId, sessionId);
    const hadPrevious = this.viewedAt.has(key);
    const previous = this.viewedAt.get(key) ?? null;
    const request = Symbol();
    this.readRequests.set(key, request);
    const viewedAt = read ? observedAt || Date.now() : null;
    this.publishRead(key, viewedAt);
    try {
      const confirmed = await connection.api.setSessionReadState(sessionId, viewedAt);
      if (this.connectionFor(hostId) !== connection || this.readRequests.get(key) !== request) return;
      this.publishRead(key, confirmed);
    } catch (error) {
      if (this.connectionFor(hostId) === connection && this.readRequests.get(key) === request) {
        if (hadPrevious) {
          this.publishRead(key, previous);
        } else {
          this.viewedAt.delete(key);
          const unread = new Map(this.snapshot.unread);
          unread.delete(key);
          this.lastRowChange = { previous: this.snapshot, keys: [key] };
          this.snapshot = { ...this.snapshot, viewedAt: new Map(this.viewedAt), unread };
          this.changes.notify();
        }
      }
      throw error;
    } finally {
      if (this.readRequests.get(key) === request) this.readRequests.delete(key);
    }
  }

  async setWatching(
    hostId: string,
    sessionId: string,
    target: { readonly repository: string; readonly number: number },
    watching: boolean,
  ): Promise<SessionPullRequestWatchOutcome> {
    const connection = this.requireConnection(hostId);
    const outcome = await connection.api.sessionPullRequestWatch(sessionId, target.repository, target.number, watching);
    await this.refreshPullRequests(hostId, sessionId);
    return outcome;
  }

  async linkPullRequest(hostId: string, sessionId: string, url: string): Promise<void> {
    const connection = this.requireConnection(hostId);
    await connection.api.sessionPullRequestPut(sessionId, url);
    if (this.connectionFor(hostId) === connection) await this.refreshPullRequests(hostId, sessionId);
  }

  async unlinkPullRequest(
    hostId: string,
    sessionId: string,
    target: { readonly repository: string; readonly number: number },
  ): Promise<void> {
    const connection = this.requireConnection(hostId);
    await connection.api.sessionPullRequestDelete(sessionId, {
      repository: target.repository,
      number: target.number,
    });
    if (this.connectionFor(hostId) === connection) await this.refreshPullRequests(hostId, sessionId);
  }

  async rename(hostId: string, sessionId: string, title: string | null): Promise<void> {
    await this.requireConnection(hostId).api.setSessionTitle(sessionId, title, "manual");
  }

  forgetHost(hostId: string): void {
    this.pinRequests.set(hostId, (this.pinRequests.get(hostId) ?? 0) + 1);
    this.dropHostEntries(this.pins, hostId);
    this.dropHostEntries(this.states, hostId);
    this.dropHostEntries(this.views, hostId);
    this.dropHostEntries(this.pullRequests, hostId);
    this.dropHostEntries(this.prReads, hostId);
    this.dropHostEntries(this.attention, hostId);
    this.attentionReads.delete(hostId);
    this.dropHostEntries(this.liveStatus, hostId);
    this.dropHostEntries(this.executions, hostId);
    this.dropHostEntries(this.pendingQuestions, hostId);
    this.dropHostEntries(this.awaitingApprovals, hostId);
    this.dropHostEntries(this.agentActivity, hostId);
    this.dropHostEntries(this.statusSince, hostId);
    this.dropHostEntries(this.viewedAt, hostId);
    this.dropHostEntries(this.readRequests, hostId);
    this.publish();
  }

  private removePin(hostId: string, sessionId: string): void {
    this.pinRequests.set(hostId, (this.pinRequests.get(hostId) ?? 0) + 1);
    this.pins.delete(threadKey(hostId, sessionId));
  }

  private watch(hostId: string, connection: ThreadListConnection): void {
    if (this.watched.has(connection)) return;
    this.watched.add(connection);
    connection.events.subscribe("attention.snapshotChanged", ({ entries }) => {
      if (this.connectionFor(hostId) === connection) this.receiveAttention(hostId, entries);
    });
    connection.events.subscribe("session.readStateChanged", ({ sessionId, viewedAt }) => {
      if (this.connectionFor(hostId) !== connection) return;
      const key = threadKey(hostId, sessionId);
      this.readRequests.delete(key);
      this.publishRead(key, viewedAt);
    });
    connection.events.subscribe("session.stateChanged", ({ sessionId, state }) => {
      this.write(this.states, hostId, connection, sessionId, state);
    });
    connection.events.subscribe("session.viewChanged", ({ sessionId, view }) => {
      if (this.connectionFor(hostId) !== connection) return;
      if (view.archivedAt !== null) this.removePin(hostId, sessionId);
      this.write(this.views, hostId, connection, sessionId, view);
    });
    connection.events.subscribe("session.pullRequestsChanged", ({ sessionId }) => {
      void this.refreshPullRequests(hostId, sessionId);
    });
    connection.events.subscribe("session.executionChanged", ({ sessionId, toolId, execution }) => {
      if (toolId || this.connectionFor(hostId) !== connection) return;
      const key = threadKey(hostId, sessionId);
      const held = this.executions.get(key);
      if (held && held.revision >= execution.revision) return;
      this.executions.set(key, execution);
      const status = sessionExecutionStatus(execution);
      const pending = execution.hasPendingQuestion === true;
      const approval = status === "awaiting_input" && execution.awaitingApproval === true;
      const keepsActivity = isTurnLive(status);
      this.setLiveStatus(key, status, pending, execution.current?.startedAt ?? execution.lastTurn?.endedAt ?? 0);
      if (approval) this.awaitingApprovals.add(key);
      else this.awaitingApprovals.delete(key);
      if (!keepsActivity) this.agentActivity.delete(key);
      this.lastRowChange = { previous: this.snapshot, keys: [key] };
      this.snapshot = {
        ...this.snapshot,
        liveStatus: new Map(this.liveStatus),
        executions: new Map(this.executions),
        pendingQuestions: new Set(this.pendingQuestions),
        awaitingApprovals: new Set(this.awaitingApprovals),
        agentActivity: new Map(this.agentActivity),
        statusSince: new Map(this.statusSince),
      };
      this.changes.notify();
    });
    connection.events.subscribe("session.activityChanged", ({ sessionId, activity }) => {
      if (this.connectionFor(hostId) !== connection) return;
      const sessionKey = threadKey(hostId, sessionId);
      const live = this.liveStatus.get(sessionKey);
      if (activity !== null && live !== undefined && !isTurnLive(live)) return;
      if (this.agentActivity.get(sessionKey) === (activity ?? undefined)) return;
      if (activity === null) this.agentActivity.delete(sessionKey);
      else this.agentActivity.set(sessionKey, activity);
      this.lastRowChange = { previous: this.snapshot, keys: [sessionKey] };
      this.snapshot = { ...this.snapshot, agentActivity: new Map(this.agentActivity) };
      this.changes.notify();
    });
    connection.onReset(() => {
      if (this.connectionFor(hostId) !== connection) return;
      this.pinRequests.set(hostId, (this.pinRequests.get(hostId) ?? 0) + 1);
      this.dropHostEntries(this.prReads, hostId);
      this.attentionReads.delete(hostId);
      this.dropHostEntries(this.readRequests, hostId);
      this.pendingResetHosts.add(hostId);
    });
  }

  private setLiveStatus(key: string, status: SessionStatus, hasPendingQuestion: boolean, at: number): void {
    const previous = this.liveStatus.get(key);
    const shown = (value: SessionStatus, pending: boolean) => resolveThreadListV2Status({ status: "idle" }, value, pending);
    if (
      previous === undefined ||
      (status === "completed" && previous !== status) ||
      shown(previous, this.pendingQuestions.has(key)) !== shown(status, hasPendingQuestion)
    ) {
      this.statusSince.set(key, at);
    }
    this.liveStatus.set(key, status);
    if (hasPendingQuestion) this.pendingQuestions.add(key);
    else this.pendingQuestions.delete(key);
  }

  private write<Value>(
    into: Map<string, Value>,
    hostId: string,
    connection: ThreadListConnection,
    sessionId: string,
    value: Value | null,
  ): void {
    if (!value || this.connectionFor(hostId) !== connection) return;
    into.set(threadKey(hostId, sessionId), value);
    this.publish();
  }

  private async refreshPullRequests(hostId: string, sessionId: string): Promise<void> {
    const connection = this.connectionFor(hostId);
    if (!connection) return;
    const key = threadKey(hostId, sessionId);
    const read = Symbol();
    this.prReads.set(key, read);
    const state = await connection.api.sessionPullRequests(sessionId).catch(() => null);
    if (this.prReads.get(key) !== read) return;
    this.prReads.delete(key);
    if (!state || this.connectionFor(hostId) !== connection) return;
    this.pullRequests.set(key, state);
    this.lastRowChange = { previous: this.snapshot, keys: [key] };
    this.snapshot = { ...this.snapshot, pullRequests: new Map(this.pullRequests) };
    this.changes.notify();
  }

  private requireConnection(hostId: string): ThreadListConnection {
    const connection = this.connectionFor(hostId);
    if (!connection) throw new Error("This host cannot be reached now.");
    return connection;
  }

  private dropHostEntries(map: Map<string, unknown> | Set<string>, hostId: string): void {
    const prefix = threadKey(hostId, "");
    for (const key of Array.from(map.keys())) if (key.startsWith(prefix)) map.delete(key);
  }

  private publishRead(key: string, at: number | null): void {
    if (this.viewedAt.get(key) === at) return;
    this.viewedAt.set(key, at);
    this.lastRowChange = { previous: this.snapshot, keys: [key] };
    this.snapshot = { ...this.snapshot, viewedAt: new Map(this.viewedAt), unread: new Map(this.snapshot.unread).set(key, at === null) };
    this.changes.notify();
  }

  private publish(): void {
    this.lastRowChange = undefined;
    this.snapshot = {
      attention: new Map(this.attention),
      pins: new Map(this.pins),
      states: new Map(this.states),
      views: new Map(this.views),
      liveStatus: new Map(this.liveStatus),
      executions: new Map(this.executions),
      pendingQuestions: new Set(this.pendingQuestions),
      awaitingApprovals: new Set(this.awaitingApprovals),
      agentActivity: new Map(this.agentActivity),
      statusSince: new Map(this.statusSince),
      viewedAt: new Map(this.viewedAt),
      unread: new Map(Array.from(this.viewedAt, ([key, at]) => [key, at === null])),
      pullRequests: new Map(this.pullRequests),
    };
    this.changes.notify();
  }
}

function isTurnLive(status: SessionStatus): boolean {
  return status === "running" || status === "connecting";
}
