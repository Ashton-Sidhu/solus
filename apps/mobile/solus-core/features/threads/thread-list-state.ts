import type { AgentActivity } from "@solus/contracts/agent-activity";
import type { AttentionEntry } from "@solus/contracts/attention-types";
import type { HostApi } from "@solus/client-core/host-api";
import type { HostEventSubscriber } from "@solus/client-core/host-event-subscriber";
import { completeSessionTree, type SessionCompletionTarget } from "@solus/client-core/session-completion";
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

/**
 * What T3 Code's thread list shows beyond a session's record, from each host:
 * its live status, and what changed after the record was read. The record
 * carries its shared state, this person's own view, and its pull requests
 * (docs/plans/session-archive.md). A settle by a session's pull requests or
 * task arrives with the new shared state, this person's settle, archive, or
 * snooze with their new view, and both are written here
 * with nothing read back. A pull request change is read again for that one
 * session.
 *
 * A session's home keeps its state, view, and links. On mobile the home is
 * the host connection the session came from: this app does not connect to an
 * organization's Solus API.
 */

/** The part of a host connection this store uses. */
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

/** Whether the Snoozed and Settled shelves show their rows; kept on this device. */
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
    // A damaged value falls back to the defaults below.
  }
  return { snoozed: false, settled: false };
}

const EMPTY_FACTS: ThreadListV2Facts = {
  states: new Map(),
  views: new Map(),
  liveStatus: new Map(),
  pullRequests: new Map(),
};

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
  private readonly viewedAt = new Map<string, number | null>();
  private readonly pullRequests = new Map<string, SessionPullRequestState>();
  private readonly watched = new WeakSet<ThreadListConnection>();
  /** A stable snapshot, replaced only when something changes. */
  private snapshot: ThreadListV2Facts = EMPTY_FACTS;
  private lastRowChange?: { previous: ThreadListV2Facts; keys: string[] };
  private expansion: ThreadListShelfExpansion;

  constructor(
    private readonly connectionFor: (hostId: string) => ThreadListConnection | null,
    private readonly storage: KeyValueStore,
    private readonly resolveHostId: (runnerHostId: string) => string = (id) => id,
  ) {
    this.expansion = readShelfExpansion(storage.getItem(SHELF_EXPANSION_KEY));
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

  /** Follows one host's announcements: the records read before them stay
   *  current. Its pins come with the thread directory's whole read of the
   *  host, which reads them here (`loadPins`). */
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

  /**
   * The host's session shell changed (docs/plans/mobile-session-shell.md §6):
   * its rows carry the pins, the attention, and the agent activity. The
   * host's events still follow the views, states, and executions, so a row
   * action keeps its quick local change. The activity of a saved shell is old,
   * so only a live shell gives it.
   */
  receiveShell(hostId: string, rows: readonly SessionShellRow[], live: boolean): void {
    const connection = this.connectionFor(hostId);
    if (connection) this.watch(hostId, connection);
    const pins = shellPins(hostId, rows);
    const prefix = threadKey(hostId, "");
    const heldPins = [...this.pins].filter(([key]) => key.startsWith(prefix));
    if (heldPins.length !== pins.length ||
        pins.some((pin) => this.pins.get(threadKey(hostId, pin.sessionId))?.pinnedAt !== pin.pinnedAt)) {
      this.pinRequests.set(hostId, (this.pinRequests.get(hostId) ?? 0) + 1);
      this.restorePins(hostId, pins);
    }
    this.receiveAttention(hostId, rows.flatMap((row) => (row.attention ? [row.attention] : [])));
    if (!live) return;
    const keys: string[] = [];
    for (const { record, agentActivity } of rows) {
      const key = threadKey(hostId, record.sessionId);
      const held = this.agentActivity.get(key);
      if (agentActivity === null ? held === undefined : held !== undefined && JSON.stringify(held) === JSON.stringify(agentActivity)) continue;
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

  /** Read the host's pins after connect, refresh, or a toggle, and answer
   *  them. A failed read keeps prior pins. */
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
    await connection.api.togglePinnedSession(pin);
    await this.loadPins(thread.hostId);
  }

  completeTree(hostId: string, sessionId: string, checkScope: () => void): Promise<SessionCompletionTarget[]> {
    return completeSessionTree({ serverId: hostId, sessionId }, {
      apiFor: (serverId) => this.requireConnection(serverId).api,
      childHome: (serverId, child) => child.runnerHostId ? this.resolveHostId(child.runnerHostId) : serverId,
      settle: (target) => this.setSettled(target.serverId, target.sessionId, true),
      checkScope,
    });
  }

  /** Settle a session in this person's list, or make a settled one active
   *  again. The list changes at once; a refusal from the host puts the
   *  previous state back. */
  async setSettled(hostId: string, sessionId: string, settled: boolean): Promise<void> {
    const connection = this.requireConnection(hostId);
    this.watch(hostId, connection);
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
      const { state, view } = await connection.api.sessionUpdate(sessionId, { settled });
      if (this.connectionFor(hostId) !== connection) return;
      // Only an editor's unsettle ends the shared settle; the answer says when it did.
      if (state) this.write(this.states, hostId, connection, sessionId, state);
      else if (!settled) restoreState();
      if (view) this.write(this.views, hostId, connection, sessionId, view);
      this.publish();
    } catch (error) {
      if (this.connectionFor(hostId) !== connection) throw error;
      restoreState();
      if (previousView) this.views.set(key, previousView);
      else this.views.delete(key);
      this.publish();
      throw error;
    }
  }

  /** Snooze a session in this person's list until a wake time; null wakes it now. */
  async snooze(hostId: string, sessionId: string, until: number | null): Promise<void> {
    const connection = this.requireConnection(hostId);
    this.watch(hostId, connection);
    this.write(this.views, hostId, connection, sessionId, (await connection.api.sessionUpdate(sessionId, { snoozedUntil: until })).view ?? null);
  }

  /** Take a session out of this person's list, or return it. Archive keeps
   *  the settle and the snooze, so it returns to the shelf it left. */
  async setArchived(hostId: string, sessionId: string, archived: boolean): Promise<void> {
    const connection = this.requireConnection(hostId);
    this.watch(hostId, connection);
    const key = threadKey(hostId, sessionId);
    const previousView = this.views.get(key);
    this.views.set(key, { ...(previousView ?? EMPTY_SESSION_VIEW), archivedAt: archived ? Date.now() : null });
    this.publish();
    try {
      const { view } = await connection.api.sessionUpdate(sessionId, { archived });
      if (archived) this.removePin(hostId, sessionId);
      this.write(this.views, hostId, connection, sessionId, view ?? null);
    } catch (error) {
      if (previousView) this.views.set(key, previousView);
      else this.views.delete(key);
      this.publish();
      throw error;
    }
  }

  /** Apply the host's answer before the next row move, even when the event arrives later. */
  async setListControls(hostId: string, sessionId: string, change: Pick<SessionChange, "pinOrderKey" | "activeOrderKey" | "autoSettle">): Promise<void> {
    const connection = this.requireConnection(hostId);
    this.watch(hostId, connection);
    const {view, state} = await connection.api.sessionUpdate(sessionId, change);
    if (state) this.write(this.states, hostId, connection, sessionId, state);
    if (view) this.write(this.views, hostId, connection, sessionId, view);
  }

  /** A read boundary belongs to one session on one host. Watch before writing
   *  so changes from other clients update the same list. */
  async markRead(hostId: string, sessionId: string, read: boolean): Promise<void> {
    const connection = this.requireConnection(hostId);
    this.watch(hostId, connection);
    const viewedAt = read ? Date.now() : null;
    const confirmed = await connection.api.setSessionReadState(sessionId, viewedAt);
    if (this.connectionFor(hostId) !== connection) return;
    this.publishRead(threadKey(hostId, sessionId), confirmed);
  }

  /** Watch a session's pull request, or stop: its agent wakes on news
      (docs/plans/pr-watch.md). Answers what the host did. */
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

  /** Remove a pull request from a session. PR sync does not link it again
      (docs/plans/session-pull-requests.md). */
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

  /** Name a session; an empty name goes back to the derived title. */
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
    this.publish();
  }

  private removePin(hostId: string, sessionId: string): void {
    // An older manifest read must not restore a pin removed by a later action.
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
      this.publishRead(threadKey(hostId, sessionId), viewedAt);
    });
    connection.events.subscribe("session.stateChanged", ({ sessionId, state }) => {
      this.write(this.states, hostId, connection, sessionId, state);
    });
    // Only this person's connections hear their own view change.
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
      // The agent activity belongs to a running turn; any other status ends it.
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
      // An activity sent as the turn ended changes nothing. With no live
      // status yet (after a reconnect), the record's running turn takes it.
      if (activity !== null && live !== undefined && !isTurnLive(live)) return;
      if (this.agentActivity.get(sessionKey) === (activity ?? undefined)) return;
      if (activity === null) this.agentActivity.delete(sessionKey);
      else this.agentActivity.set(sessionKey, activity);
      this.lastRowChange = { previous: this.snapshot, keys: [sessionKey] };
      this.snapshot = { ...this.snapshot, agentActivity: new Map(this.agentActivity) };
      this.changes.notify();
    });
    // A fresh server session forgets what was live, and a change may have
    // been missed; the records read again answer it, and the directory's
    // whole read of the new session reads the pins again.
    connection.onReset(() => {
      if (this.connectionFor(hostId) !== connection) return;
      this.pinRequests.set(hostId, (this.pinRequests.get(hostId) ?? 0) + 1);
      this.dropHostEntries(this.liveStatus, hostId);
      this.dropHostEntries(this.pendingQuestions, hostId);
      this.dropHostEntries(this.awaitingApprovals, hostId);
      this.dropHostEntries(this.agentActivity, hostId);
      this.dropHostEntries(this.statusSince, hostId);
      this.dropHostEntries(this.viewedAt, hostId);
      this.dropHostEntries(this.states, hostId);
      this.dropHostEntries(this.views, hostId);
      this.dropHostEntries(this.pullRequests, hostId);
      this.dropHostEntries(this.prReads, hostId);
      this.dropHostEntries(this.attention, hostId);
      this.attentionReads.delete(hostId);
      this.publish();
    });
  }

  /** A row's elapsed time counts from the change into what it shows: a
   *  connecting session that starts running is still the same "Working". */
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

  /** A state or view the host announced or answered overrides the record
   *  read before it. An empty one is kept too, so it overrides a stale
   *  record. A host that does not keep the session answers null. */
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

  /** One session's links changed: they are read again for that session. A
   *  host that fails the read keeps the links shown. */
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

/** A status in which a turn starts or runs, so its agent activity stays. */
function isTurnLive(status: SessionStatus): boolean {
  return status === "running" || status === "connecting";
}
