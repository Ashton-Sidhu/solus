import { Listeners } from "@solus-mobile/lib/listeners";

export class HandedShares {
  readonly changes = new Listeners();
  private readonly shareIdByFlowKey = new Map<string, string>();

  shareOf(flowKey: string | undefined): string | null {
    return (flowKey !== undefined && this.shareIdByFlowKey.get(flowKey)) || null;
  }

  isHanded(shareId: string): boolean {
    for (const handed of this.shareIdByFlowKey.values()) {
      if (handed === shareId) return true;
    }
    return false;
  }

  hand(flowKey: string, shareId: string): void {
    if (this.shareIdByFlowKey.get(flowKey) === shareId) return;
    this.shareIdByFlowKey.set(flowKey, shareId);
    this.changes.notify();
  }

  keepOnly(liveFlowKeys: ReadonlySet<string>): void {
    let removed = false;
    for (const flowKey of Array.from(this.shareIdByFlowKey.keys())) {
      if (liveFlowKeys.has(flowKey)) continue;
      this.shareIdByFlowKey.delete(flowKey);
      removed = true;
    }
    if (removed) this.changes.notify();
  }
}

export const handedShares = new HandedShares();
