import {
  AGENT_ACTIVITY_IDLE_AFTER_MS,
  AGENT_ACTIVITY_STALE_AFTER_MS,
  type AgentActivityCard,
} from "@solus/contracts/uplink";
import type { KeyValueStore } from "@solus-mobile/platform/ports";
import {
  deriveAgentActivity,
  type AgentActivityInput,
} from "./agent-activity-model";


export interface LiveActivityHandle {
  getId(): string;
  update(props: AgentActivityCard, staleDate: Date): Promise<void>;
  end(
    policy: "default" | "immediate",
    props?: AgentActivityCard,
  ): Promise<void>;
  onPushToken(listener: (pushToken: string) => void): () => void;
}

export interface LiveActivityBridge {
  instances(): LiveActivityHandle[];
  start(props: AgentActivityCard, staleDate: Date): LiveActivityHandle | null;
}

export interface LiveActivityRelay {
  register(
    pushToken: string,
    generation: number,
    card: AgentActivityCard,
  ): void;
  unregister(pushToken: string): void;
}

export interface AgentLiveActivityDeps {
  readonly bridge: LiveActivityBridge;
  readonly ready: () => boolean;
  readonly read: () => Pick<
    AgentActivityInput,
    "threads" | "liveStatus" | "awaitingApprovals" | "projectTitleOf"
  >;
  readonly enabled: () => boolean;
  readonly foreground: () => boolean;
  readonly now: () => number;
  readonly storage: Pick<KeyValueStore, "getItem" | "setItem" | "removeItem">;
  readonly relay: LiveActivityRelay;
  readonly scope: string;
  readonly schedule?: (run: () => void, delayMs: number) => () => void;
  readonly onError?: (error: unknown) => void;
}

const SCOPE_KEY = "solus.liveActivities.scope";
const TRACKED_KEY = "solus.liveActivities.tracked";
const IDLE_SINCE_KEY = "solus.liveActivities.idleSince";

function scheduleIdle(run: () => void, delayMs: number): () => void {
  const timer = setTimeout(run, delayMs);
  return () => clearTimeout(timer);
}

export class AgentLiveActivityController {
  private activity: LiveActivityHandle | null = null;
  private adopted = false;
  private tracked: ReadonlyMap<string, number | null> = new Map();
  private sent = "";
  private card: AgentActivityCard | null = null;
  private pushToken: string | null = null;
  private stopPushToken: (() => void) | null = null;
  private generation = 0;
  private idleSince: number | null = null;
  private cancelIdle: (() => void) | null = null;

  constructor(private readonly deps: AgentLiveActivityDeps) {}

  sync(): void {
    if (!this.deps.enabled()) {
      this.endAll("immediate");
      return;
    }
    if (!this.deps.ready()) return;
    this.adopt();
    if (this.activity && !this.isActive(this.activity))
      this.drop(this.activity);
    const state = deriveAgentActivity({
      ...this.deps.read(),
      tracked: this.tracked,
      now: this.deps.now(),
    });
    this.track(state.tracked);
    if (!state.props) {
      this.endAll("immediate");
      return;
    }
    if (state.activeCount === 0) {
      if (!this.activity) return;
      if (this.idleSince === null) {
        this.idleSince = this.deps.now();
        this.deps.storage.setItem(IDLE_SINCE_KEY, String(this.idleSince));
      }
      const remaining =
        this.idleSince + AGENT_ACTIVITY_IDLE_AFTER_MS - this.deps.now();
      if (remaining <= 0) {
        this.endAll("immediate");
        return;
      }
      if (!this.cancelIdle)
        this.cancelIdle = (this.deps.schedule ?? scheduleIdle)(() => {
          this.cancelIdle = null;
          this.sync();
        }, remaining);
    } else {
      this.clearIdle();
    }
    const staleDate = new Date(this.deps.now() + AGENT_ACTIVITY_STALE_AFTER_MS);
    const content = JSON.stringify({
      ...state.props,
      updatedAt: "",
      activities: state.props.activities.map((row) => ({
        ...row,
        updatedAt: "",
      })),
    });
    if (!this.activity) {
      if (!this.deps.foreground()) return;
      try {
        this.setActivity(this.deps.bridge.start(state.props, staleDate));
        this.sent = content;
        this.sendToRelay(state.props);
      } catch (error) {
        this.deps.onError?.(error);
      }
      return;
    }
    if (content === this.sent) return;
    this.sent = content;
    this.sendToRelay(state.props);
    const card = this.activity;
    card.update(state.props, staleDate).catch((error: unknown) => {
      if (this.activity !== card || this.sent !== content) return;
      if (!this.isActive(card)) this.drop(card);
      else this.sent = "";
      this.deps.onError?.(error);
    });
  }

  refresh(): void {
    this.sent = "";
    this.sync();
  }

  clear(): void {
    this.endAll("immediate");
  }

  dispose(): void {
    this.cancelIdle?.();
    this.cancelIdle = null;
    this.stopPushToken?.();
    this.stopPushToken = null;
  }

  private clearIdle(): void {
    this.cancelIdle?.();
    this.cancelIdle = null;
    this.idleSince = null;
    if (this.deps.storage.getItem(IDLE_SINCE_KEY) !== null)
      this.deps.storage.removeItem(IDLE_SINCE_KEY);
  }

  private adopt(): void {
    if (this.adopted) return;
    this.adopted = true;
    let existing: LiveActivityHandle[] = [];
    try {
      existing = this.deps.bridge.instances();
    } catch (error) {
      this.deps.onError?.(error);
    }
    if (this.deps.storage.getItem(SCOPE_KEY) !== this.deps.scope) {
      this.deps.storage.setItem(SCOPE_KEY, this.deps.scope);
      this.deps.storage.removeItem(TRACKED_KEY);
      this.clearIdle();
      for (const card of existing) this.guard(card.end("immediate"));
      return;
    }
    const [first, ...extra] = existing;
    for (const card of extra) this.guard(card.end("immediate"));
    this.setActivity(first ?? null);
    if (first)
      this.tracked = new Map(this.savedKeys().map((key) => [key, null]));
    else this.deps.storage.removeItem(TRACKED_KEY);
    const savedIdle = this.deps.storage.getItem(IDLE_SINCE_KEY);
    const idleSince = savedIdle === null ? NaN : Number(savedIdle);
    if (first && Number.isFinite(idleSince)) this.idleSince = idleSince;
    else this.clearIdle();
  }

  private endAll(policy: "default" | "immediate"): void {
    this.adopt();
    this.clearIdle();
    const card = this.activity;
    this.setActivity(null);
    this.track(new Map());
    this.sent = "";
    if (card) this.guard(card.end(policy));
  }

  private isActive(card: LiveActivityHandle): boolean {
    try {
      const id = card.getId();
      return this.deps.bridge
        .instances()
        .some((instance) => instance.getId() === id);
    } catch (error) {
      this.deps.onError?.(error);
      return true;
    }
  }

  private drop(card: LiveActivityHandle): void {
    if (this.activity !== card) return;
    this.setActivity(null);
    this.clearIdle();
    this.sent = "";
  }

  private setActivity(next: LiveActivityHandle | null): void {
    if (next === this.activity) return;
    this.stopPushToken?.();
    this.stopPushToken = null;
    this.forgetPushToken();
    this.card = null;
    this.activity = next;
    if (!next) return;
    this.stopPushToken = next.onPushToken((pushToken) => {
      if (this.activity !== next || pushToken === this.pushToken) return;
      this.forgetPushToken();
      this.pushToken = pushToken;
      if (this.card) this.register(pushToken, this.card);
    });
  }

  private sendToRelay(card: AgentActivityCard): void {
    this.card = card;
    if (this.pushToken) this.register(this.pushToken, card);
  }

  private register(pushToken: string, card: AgentActivityCard): void {
    this.generation = Math.max(this.deps.now(), this.generation + 1);
    this.deps.relay.register(pushToken, this.generation, card);
  }

  private forgetPushToken(): void {
    if (this.pushToken) this.deps.relay.unregister(this.pushToken);
    this.pushToken = null;
  }

  private track(next: ReadonlyMap<string, number | null>): void {
    const changed =
      next.size !== this.tracked.size ||
      [...next.keys()].some((key) => !this.tracked.has(key));
    this.tracked = next;
    if (!changed) return;
    if (next.size === 0) this.deps.storage.removeItem(TRACKED_KEY);
    else
      this.deps.storage.setItem(TRACKED_KEY, JSON.stringify([...next.keys()]));
  }

  private savedKeys(): string[] {
    try {
      const saved: unknown = JSON.parse(
        this.deps.storage.getItem(TRACKED_KEY) ?? "[]",
      );
      return Array.isArray(saved)
        ? saved.filter((key): key is string => typeof key === "string")
        : [];
    } catch {
      return [];
    }
  }

  private guard(work: Promise<void>): void {
    work.catch((error: unknown) => this.deps.onError?.(error));
  }
}
