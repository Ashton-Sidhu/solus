import { useListened } from "@solus-mobile/app/app-context";
import { Listeners } from "@solus-mobile/lib/listeners";

class SessionOrderState {
  readonly changes = new Listeners();
  private arrangementOpen = false;
  private dropBusy = false;

  isArrangementOpen = (): boolean => this.arrangementOpen;

  isDropBusy = (): boolean => this.dropBusy;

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
}

export const sessionOrder = new SessionOrderState();

export function useSessionArrangementOpen(): boolean {
  return useListened(sessionOrder.changes, sessionOrder.isArrangementOpen);
}

export function useSessionDropBusy(): boolean {
  return useListened(sessionOrder.changes, sessionOrder.isDropBusy);
}
