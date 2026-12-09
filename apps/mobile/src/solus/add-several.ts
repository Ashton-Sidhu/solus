import type { DiscoveredServer } from "@solus/contracts/types";
import { Listeners } from "@solus-mobile/lib/listeners";

export type AddOutcome =
  | { state: "waiting" }
  | { state: "added" }
  | { state: "failed"; message: string };

export interface AddSeveralState {
  selected: ReadonlySet<string>;
  outcomes: ReadonlyMap<string, AddOutcome>;
  checkCode: string | null;
  isRunning: boolean;
}

export type PairByApproval = (
  host: DiscoveredServer,
  checkCode: string,
  signal: AbortSignal,
) => Promise<void>;

export class AddSeveral {
  readonly changes = new Listeners();
  private state: AddSeveralState = {
    selected: new Set(),
    outcomes: new Map(),
    checkCode: null,
    isRunning: false,
  };
  private controller: AbortController | null = null;

  constructor(private readonly makeCheckCode: () => string) {}

  snapshot = (): AddSeveralState => this.state;

  toggle(hostId: string): void {
    const selected = new Set(this.state.selected);
    if (!selected.delete(hostId)) selected.add(hostId);
    this.set({ selected });
  }

  toggleAll(hosts: readonly DiscoveredServer[]): void {
    const open = hosts.filter(
      (host) => this.state.outcomes.get(host.hostId)?.state !== "added",
    );
    const isAll = open.length > 0 && open.every((host) => this.state.selected.has(host.hostId));
    const selected = new Set(this.state.selected);
    for (const host of open) {
      if (isAll) selected.delete(host.hostId);
      else selected.add(host.hostId);
    }
    this.set({ selected });
  }

  async add(hosts: readonly DiscoveredServer[], pair: PairByApproval): Promise<void> {
    const chosen = hosts.filter((host) => this.state.selected.has(host.hostId));
    if (this.state.isRunning || !chosen.length) return;
    const controller = new AbortController();
    this.controller = controller;
    const checkCode = this.makeCheckCode();
    const outcomes = new Map(this.state.outcomes);
    for (const host of chosen) outcomes.set(host.hostId, { state: "waiting" });
    this.set({ checkCode, isRunning: true, outcomes });
    try {
      await Promise.all(
        chosen.map(async (host) => {
          const { hostId } = host;
          try {
            await pair(host, checkCode, controller.signal);
            const selected = new Set(this.state.selected);
            selected.delete(hostId);
            this.setOutcome(hostId, { state: "added" }, { selected });
          } catch (error) {
            this.setOutcome(
              hostId,
              controller.signal.aborted
                ? null
                : { state: "failed", message: error instanceof Error ? error.message : String(error) },
            );
          }
        }),
      );
    } finally {
      if (this.controller === controller) {
        this.controller = null;
        this.set({ checkCode: null, isRunning: false });
      }
    }
  }

  stop(): void {
    this.controller?.abort();
  }

  private setOutcome(
    hostId: string,
    outcome: AddOutcome | null,
    patch: Partial<AddSeveralState> = {},
  ): void {
    const outcomes = new Map(this.state.outcomes);
    if (outcome) outcomes.set(hostId, outcome);
    else outcomes.delete(hostId);
    this.set({ ...patch, outcomes });
  }

  private set(patch: Partial<AddSeveralState>): void {
    this.state = { ...this.state, ...patch };
    this.changes.notify();
  }
}
