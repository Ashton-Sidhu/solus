import { orderedSessionSection } from "@solus-mobile/features/sessions/session-list-layout";
import type { SessionPlacement } from "@solus-mobile/features/sessions/session-row";
import { useCallback, useSyncExternalStore } from "react";

import { solus } from "../../runtime";
import { hostRows } from "../layout/workspace/host-stores";
import { sessionListDeps } from "./session-list-deps";
import { computeSessionMoveAvailability, type SessionMoveAvailability } from "./threadOrder";

export const MOVE_UP = 1;
export const MOVE_DOWN = 2;

let held: {
  readonly placements: readonly SessionPlacement[];
  readonly hosts: ReturnType<typeof hostRows.rows>;
  readonly isWorkingShelfEnabled: boolean;
  readonly answer: ReadonlyMap<string, SessionMoveAvailability>;
} | null = null;

export function sessionMoveAvailability(isWorkingShelfEnabled: boolean): ReadonlyMap<string, SessionMoveAvailability> {
  const placements = solus.sessionList.placements();
  const hosts = hostRows.rows();
  if (
    held &&
    held.placements === placements &&
    held.hosts === hosts &&
    held.isWorkingShelfEnabled === isWorkingShelfEnabled
  )
    return held.answer;
  const reorderableHostIds = new Set(hosts.filter((host) => host.hasListControls).map((host) => host.hostId));
  const now = Date.now();
  const section = (name: "pinned" | "active") =>
    computeSessionMoveAvailability({
      ordered: orderedSessionSection(placements, name, sessionListDeps, now),
      all: placements,
      section: name,
      reorderableHostIds,
    });
  const answer = new Map([...section("pinned"), ...(isWorkingShelfEnabled ? [] : section("active"))]);
  held = { placements, hosts, isWorkingShelfEnabled, answer };
  return answer;
}

function subscribe(listener: () => void): () => void {
  const stops = [
    solus.sessionList.placementChanges.subscribe(listener),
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
