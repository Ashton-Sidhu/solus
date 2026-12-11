import { activeSortKey, planPinnedReorder } from "@solus-mobile/lib/client/state/threadSort";
import {
  generateSpreadPinOrderKeys,
  pinOrderKeyBetween,
} from "@solus-mobile/lib/shared/pinOrderKey";
import { isSnoozedAt } from "@solus-mobile/features/sessions/session-list-rules";
import type {
  SessionOrderSection,
  SessionPendingOrder,
} from "@solus-mobile/features/sessions/session-list-layout";
import type { SessionPlacement } from "@solus-mobile/features/sessions/session-row";
import { msg } from "gt-react-native";

import { m, type MessageResolver } from "../../i18n/messages";

export type SessionMoveDestination =
  | "up"
  | "down"
  | {
      readonly targetKey: string | null;
      readonly section?: SessionOrderSection | "settled";
      readonly placement: "before" | "after";
    };

export function sessionOrderAfterMove(
  orderedKeys: readonly string[],
  movedKey: string,
  destination: SessionMoveDestination,
): string[] | null {
  if (typeof destination === "object" && destination.section === "settled") return null;
  const from = orderedKeys.indexOf(movedKey);
  if (from < 0 && (typeof destination === "string" || destination.section === undefined))
    return null;
  const result = orderedKeys.filter((key) => key !== movedKey);
  let to: number;
  if (typeof destination === "string") {
    to = from + (destination === "up" ? -1 : 1);
    if (to < 0 || to >= orderedKeys.length) return null;
  } else {
    if (destination.targetKey === null) {
      if (destination.section === undefined) return null;
      to = destination.placement === "before" ? 0 : result.length;
    } else {
      const target = result.indexOf(destination.targetKey);
      if (target < 0) return null;
      to = target + (destination.placement === "after" ? 1 : 0);
    }
  }
  if (to === from) return null;
  result.splice(to, 0, movedKey);
  return result;
}

export type OrderPlacement = Pick<
  SessionPlacement,
  "key" | "hostId" | "pinOrderKey" | "activeOrderKey" | "createdAt" | "pinnedAt"
>;

export interface PendingSessionOrder extends SessionPendingOrder {
  readonly before: ReadonlyMap<string, { readonly key: string | null; readonly anchor: number }>;
  readonly assignments: ReadonlyMap<string, string>;
  readonly confirmed: ReadonlySet<string>;
  readonly commandsComplete: boolean;
}

function storedKey(placement: OrderPlacement, section: SessionOrderSection) {
  return section === "pinned" ? placement.pinOrderKey : placement.activeOrderKey;
}

function placementOrder(placement: OrderPlacement, section: SessionOrderSection) {
  return section === "pinned"
    ? { key: placement.pinOrderKey, anchor: placement.pinnedAt ?? 0 }
    : { key: activeSortKey(placement), anchor: placement.createdAt };
}

export function createSessionMovePlanner(input: {
  readonly ordered: readonly OrderPlacement[];
  readonly all?: readonly OrderPlacement[];
  readonly section: SessionOrderSection;
  readonly reorderableHostIds: ReadonlySet<string>;
}) {
  const all = input.all ?? input.ordered;
  const orderedKeys = input.ordered.map((placement) => placement.key);
  const keysByKey = new Map([
    ...all.map((placement) => [placement.key, storedKey(placement, input.section)] as const),
    ...input.ordered.map(
      (placement) => [placement.key, placementOrder(placement, input.section).key] as const,
    ),
  ]);
  const writableKeys = new Set(
    all
      .filter((placement) => input.reorderableHostIds.has(placement.hostId))
      .map((placement) => placement.key),
  );
  return (movedKey: string, destination: SessionMoveDestination) => {
    if (!writableKeys.has(movedKey)) return null;
    const nextKeys = sessionOrderAfterMove(orderedKeys, movedKey, destination);
    if (nextKeys === null) return null;
    const assignments = planPinnedReorder({
      orderedIds: nextKeys,
      keysById: keysByKey,
      movedId: movedKey,
    });
    return assignments === null ||
      assignments.length === 0 ||
      assignments.some((assignment) => !writableKeys.has(assignment.id))
      ? null
      : assignments;
  };
}

export interface SessionMoveAvailability {
  readonly canMoveUp: boolean;
  readonly canMoveDown: boolean;
}

export function computeSessionMoveAvailability(input: {
  readonly ordered: readonly OrderPlacement[];
  readonly all?: readonly OrderPlacement[];
  readonly section: SessionOrderSection;
  readonly reorderableHostIds: ReadonlySet<string>;
  readonly pendingOrder?: SessionPendingOrder | null;
}): Map<string, SessionMoveAvailability> {
  const result = new Map<string, SessionMoveAvailability>();
  if (input.pendingOrder != null) return result;
  const rows = input.ordered;
  if (rows.length < 2) {
    for (const row of rows) result.set(row.key, { canMoveUp: false, canMoveDown: false });
    return result;
  }
  const orderedKeys: string[] = [];
  const indexByKey = new Map<string, number>();
  for (const row of rows) {
    indexByKey.set(row.key, orderedKeys.length);
    orderedKeys.push(row.key);
  }
  const keysByKey = new Map<string, string | null>();
  const writableKeys = new Set<string>();
  for (const row of input.all ?? input.ordered) {
    keysByKey.set(row.key, storedKey(row, input.section));
    if (input.reorderableHostIds.has(row.hostId)) writableKeys.add(row.key);
  }
  for (const row of rows) keysByKey.set(row.key, placementOrder(row, input.section).key);
  const reservedKeys = new Set<string>();
  keysByKey.forEach((orderKey, key) => {
    if (orderKey != null && !indexByKey.has(key)) reservedKeys.add(orderKey);
  });
  const midpoints = new Map<string, string | null>();
  const fastPathKey = (beforeKey: string | null, afterKey: string | null): string | null => {
    const memoKey = `${beforeKey ?? ""}\u0000${afterKey ?? ""}`;
    const cached = midpoints.get(memoKey);
    if (cached !== undefined) return cached;
    let key = pinOrderKeyBetween(beforeKey, afterKey);
    while (key !== null && reservedKeys.has(key)) key = pinOrderKeyBetween(key, afterKey);
    midpoints.set(memoKey, key);
    return key;
  };
  const spreadKeys = generateSpreadPinOrderKeys(orderedKeys.length + reservedKeys.size)
    .filter((key) => !reservedKeys.has(key))
    .slice(0, orderedKeys.length);
  const currentKeys = orderedKeys.map((key) => keysByKey.get(key) ?? null);
  const writableRow = orderedKeys.map((key) => writableKeys.has(key));
  let baselineWrites = 0;
  let baselineUnwritableWrites = 0;
  for (let position = 0; position < orderedKeys.length; position += 1) {
    if (currentKeys[position] === spreadKeys[position]) continue;
    baselineWrites += 1;
    if (!writableRow[position]) baselineUnwritableWrites += 1;
  }
  const rewriteViable = (index: number): boolean => {
    let writes = baselineWrites;
    let unwritableWrites = baselineUnwritableWrites;
    for (const position of [index, index + 1]) {
      const other = position === index ? index + 1 : index;
      if (currentKeys[position] !== spreadKeys[position]) {
        writes -= 1;
        if (!writableRow[position]) unwritableWrites -= 1;
      }
      if (currentKeys[other] !== spreadKeys[position]) {
        writes += 1;
        if (!writableRow[other]) unwritableWrites += 1;
      }
    }
    return writes > 0 && unwritableWrites === 0;
  };
  for (const row of rows) {
    const denied = { canMoveUp: false, canMoveDown: false };
    if (!writableKeys.has(row.key)) {
      result.set(row.key, denied);
      continue;
    }
    const index = indexByKey.get(row.key);
    if (index === undefined) {
      result.set(row.key, denied);
      continue;
    }
    const adjacentAvailable = (towardUp: boolean): boolean => {
      const shifted = index + (towardUp ? -1 : 1);
      if (shifted < 0 || shifted >= orderedKeys.length) return false;
      const beforeIndex = towardUp ? index - 2 : index + 1;
      const afterIndex = towardUp ? index - 1 : index + 2;
      const before = beforeIndex < 0 ? null : (orderedKeys[beforeIndex] ?? null);
      const after = afterIndex >= orderedKeys.length ? null : (orderedKeys[afterIndex] ?? null);
      const beforeKey = before === null ? null : (keysByKey.get(before) ?? null);
      const afterKey = after === null ? null : (keysByKey.get(after) ?? null);
      if ((before === null || beforeKey != null) && (after === null || afterKey != null)) {
        const key = fastPathKey(beforeKey, afterKey);
        if (key !== null) return true;
      }
      return rewriteViable(Math.min(index, shifted));
    };
    result.set(row.key, {
      canMoveUp: adjacentAvailable(true),
      canMoveDown: adjacentAvailable(false),
    });
  }
  return result;
}


export function reconcilePendingSessionOrder(
  pending: PendingSessionOrder,
  ordered: readonly OrderPlacement[],
): PendingSessionOrder | null {
  if (ordered.length !== pending.before.size) return null;
  const confirmed = new Set(pending.confirmed);
  for (const placement of ordered) {
    const before = pending.before.get(placement.key);
    const current = placementOrder(placement, pending.section);
    if (before === undefined || current.anchor !== before.anchor) return null;
    const assigned = pending.assignments.get(placement.key);
    if (assigned !== undefined && current.key === assigned) confirmed.add(placement.key);
    else if (current.key !== before.key || confirmed.has(placement.key)) return null;
  }
  if (pending.commandsComplete && confirmed.size === pending.assignments.size) return null;
  return confirmed.size === pending.confirmed.size ? pending : { ...pending, confirmed };
}

export function sessionDropLifecycle(
  placement: SessionPlacement,
  section: SessionOrderSection,
  now: number,
) {
  if (section === "pinned") return { pin: true, unpin: false, unsettle: false, unsnooze: false };
  return {
    pin: false,
    unpin: placement.pinnedAt !== null,
    unsettle: placement.settledAt !== null,
    unsnooze: isSnoozedAt(placement, now),
  };
}

export type SessionDragSection = "pinned" | "active" | "snoozed" | "settled";

export function sessionDragAction(
  source: SessionDragSection,
  destination: SessionDragSection,
  resolve: MessageResolver = m,
) {
  if (destination === "snoozed") return null;
  if (destination === "settled")
    return source === "settled"
      ? null
      : source === "pinned"
        ? resolve(msg("Unpin and settle", { $context: "verb, thread action" }))
        : resolve(msg("Settle", { $context: "verb, thread action" }));
  if (source === destination) return resolve(msg("Reorder", { $context: "verb, thread action" }));
  if (destination === "pinned") return resolve(msg("Pin", { $context: "verb, thread action" }));
  if (source === "pinned") return resolve(msg("Unpin", { $context: "verb, thread action" }));
  if (source === "settled") return resolve(msg("Unsettle", { $context: "verb, thread action" }));
  return resolve(msg("Unsnooze", { $context: "verb, thread action" }));
}
