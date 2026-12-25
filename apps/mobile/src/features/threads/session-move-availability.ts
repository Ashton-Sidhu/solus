import { orderedSessionSection, type SessionPendingOrder } from "@solus-mobile/features/sessions/session-list-layout";
import type { SessionPlacement } from "@solus-mobile/features/sessions/session-row";
import { useCallback, useSyncExternalStore } from "react";

import { solus } from "../../runtime";
import { sessionOrder } from "./session-order";
import { hostRows } from "../layout/workspace/host-stores";
import { queuedRowKeys, sessionListDeps } from "./session-list-deps";
import { computeSessionMoveAvailability, type SessionMoveAvailability } from "./threadOrder";

export const MOVE_UP = 1;
export const MOVE_DOWN = 2;

let held: {
  readonly placements: readonly SessionPlacement[];
  readonly pendingOrder: SessionPendingOrder | null;
  readonly queued: ReadonlySet<string>;
  readonly hosts: ReturnType<typeof hostRows.rows>;
  readonly isWorkingShelfEnabled: boolean;
  readonly answer: ReadonlyMap<string, SessionMoveAvailability>;
} | null = null;

export function sessionMoveAvailability(isWorkingShelfEnabled: boolean): ReadonlyMap<string, SessionMoveAvailability> {
  const placements = solus.sessionList.placements();
  const pendingOrder = sessionOrder.pendingOrder();
  const queued = queuedRowKeys(new Set());
  const hosts = hostRows.rows();
  if (
    held &&
    held.placements === placements &&
    held.pendingOrder === pendingOrder &&
    held.queued === queued &&
    held.hosts === hosts &&
    held.isWorkingShelfEnabled === isWorkingShelfEnabled
  )
    return held.answer;
  const reorderableHostIds = new Set(hosts.filter((host) => host.hasListControls).map((host) => host.hostId));
  const now = Date.now();
  const section = (name: "pinned" | "active") =>
    computeSessionMoveAvailability({
      ordered: orderedSessionSection(placements, name, { pendingOrder, queuedKeys: queued }, sessionListDeps, now),
      all: placements,
      section: name,
      reorderableHostIds,
      pendingOrder,
    });
  const answer = new Map([...section("pinned"), ...(isWorkingShelfEnabled ? [] : section("active"))]);
  held = { placements, pendingOrder, queued, hosts, isWorkingShelfEnabled, answer };
  return answer;
}

function subscribe(listener: () => void): () => void {
  const stops = [
    solus.sessionList.placementChanges.subscribe(listener),
    sessionOrder.changes.subscribe(listener),
    hostRows.changes.subscribe(listener),
  ];
  return () => {
    for (const stop of stops) stop();
  };
}

const subscribeNever = () => () => {};

export function useSessionMoveAvailability(key: string, isWorkingShelfEnabled: boolean, visible: boolean): number {
  const read = useCallback(() => {
    const availability = sessionMoveAvailability(isWorkingShelfEnabled).get(key);
    return (availability?.canMoveUp ? MOVE_UP : 0) | (availability?.canMoveDown ? MOVE_DOWN : 0);
  }, [key, isWorkingShelfEnabled]);
  return useSyncExternalStore(visible ? subscribe : subscribeNever, read, read);
}
