import { useListened } from "@solus-mobile/app/app-context";
import {
  orderedSessionSection,
  type SessionPendingOrder,
} from "@solus-mobile/features/sessions/session-list-layout";
import { Listeners } from "@solus-mobile/lib/listeners";

import { queuedRowKeys, sessionListDeps } from "./session-list-deps";
import {
  reconcilePendingSessionOrder,
  type PendingSessionOrder,
} from "./threadOrder";
import { solus } from "../../runtime";

const MAX_TIMER_MS = 0x7fffffff;

class SessionOrderState {
  readonly changes = new Listeners();
  private arrangementOpen = false;
  private dropBusy = false;
  private pending: PendingSessionOrder | null = null;
  private shown: SessionPendingOrder | null = null;
  private stopFollowing: (() => void) | undefined;
  private wakeTimer: ReturnType<typeof setTimeout> | undefined;

  isArrangementOpen = (): boolean => this.arrangementOpen;

  isDropBusy = (): boolean => this.dropBusy;

  pendingOrder = (): SessionPendingOrder | null => this.shown;

  setArrangementOpen(open: boolean): void {
    if (this.arrangementOpen === open) return;
    this.arrangementOpen = open;
    this.changes.notify();
  }

  setDropBusy(busy: boolean): void {
    if (this.dropBusy === busy) return;
    this.dropBusy = busy;
    this.changes.notify();
  }

  beginPendingOrder(pending: PendingSessionOrder): () => void {
    this.end();
    this.pending = pending;
    this.shown = { section: pending.section, orderedKeys: pending.orderedKeys };
    const stops = [
      solus.sessionList.placementChanges.subscribe(this.reconcile),
    ];
    this.stopFollowing = () => {
      for (const stop of stops) stop();
    };
    this.changes.notify();
    this.reconcile();
    return () => {
      if (this.pending === null || this.pending.orderedKeys !== pending.orderedKeys) return;
      this.pending = { ...this.pending, commandsComplete: true };
      this.reconcile();
    };
  }

  cancelPendingOrder(): void {
    if (this.pending === null) return;
    this.end();
    this.changes.notify();
  }

  private end(): void {
    this.stopFollowing?.();
    this.stopFollowing = undefined;
    clearTimeout(this.wakeTimer);
    this.pending = null;
    this.shown = null;
  }

  private reconcile = (): void => {
    const pending = this.pending;
    if (pending === null) return;
    const now = Date.now();
    const placements = solus.sessionList.placements();
    const next = reconcilePendingSessionOrder(
      pending,
      orderedSessionSection(
        placements,
        pending.section,
        {
          pendingOrder: null,
          queuedKeys: queuedRowKeys(new Set()),
        },
        sessionListDeps,
        now,
      ),
    );
    if (next === null) {
      this.cancelPendingOrder();
      return;
    }
    this.pending = next;
    clearTimeout(this.wakeTimer);
    let wakeAt: number | null = null;
    for (const placement of placements) {
      const until = placement.snoozedUntil;
      if (until !== null && until > now && (wakeAt === null || until < wakeAt)) wakeAt = until;
    }
    if (wakeAt !== null)
      this.wakeTimer = setTimeout(this.reconcile, Math.min(wakeAt - now, MAX_TIMER_MS));
  };
}

export const sessionOrder = new SessionOrderState();

export function usePendingSessionOrder(): SessionPendingOrder | null {
  return useListened(sessionOrder.changes, sessionOrder.pendingOrder);
}

export function useSessionArrangementOpen(): boolean {
  return useListened(sessionOrder.changes, sessionOrder.isArrangementOpen);
}

export function useSessionDropBusy(): boolean {
  return useListened(sessionOrder.changes, sessionOrder.isDropBusy);
}
