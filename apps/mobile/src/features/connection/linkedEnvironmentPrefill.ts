import { Listeners } from "@solus-mobile/lib/listeners";

export interface LinkedHostPrefill {
  readonly hostId: string;
  readonly label: string;
  readonly address: string | null;
}

export const linkedHostPrefillChanges = new Listeners();

let linkedHostPrefill: LinkedHostPrefill | null = null;

export function readLinkedHostPrefill(): LinkedHostPrefill | null {
  return linkedHostPrefill;
}

export function setLinkedHostPrefill(prefill: LinkedHostPrefill | null): void {
  linkedHostPrefill = prefill;
  linkedHostPrefillChanges.notify();
}
